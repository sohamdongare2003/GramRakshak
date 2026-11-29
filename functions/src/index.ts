import { createHash } from 'node:crypto'
import { getApps, initializeApp } from 'firebase-admin/app'
import { getAuth } from 'firebase-admin/auth'
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore'
import { onDocumentCreated } from 'firebase-functions/v2/firestore'
import { onSchedule } from 'firebase-functions/v2/scheduler'
import { onCall, onRequest, HttpsError, type CallableRequest } from 'firebase-functions/v2/https'
import { parsePibRss } from './newsFeed.js'

if (getApps().length === 0) initializeApp()

const db = getFirestore()
const auth = getAuth()
const region = 'asia-south1'
const staffRoles = ['OFFICIAL', 'ADMIN']
const reportStatuses = ['SUBMITTED', 'ACKNOWLEDGED', 'IN_PROGRESS', 'RESOLVED', 'REJECTED'] as const
type ReportStatus = typeof reportStatuses[number]

function requireUid(request: CallableRequest<unknown>) {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Sign in to perform this action.')
  return request.auth.uid
}

function requireText(value: unknown, field: string, maxLength: number) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > maxLength) {
    throw new HttpsError('invalid-argument', `${field} is required and must be at most ${maxLength} characters.`)
  }
  return value.trim()
}

function normalizeVillageName(name: string) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')
}

function assertActiveStaffProfile(profile: FirebaseFirestore.DocumentData | undefined, uid: string, villageId: string, claimRole: unknown) {
  if (typeof claimRole !== 'string' || !staffRoles.includes(claimRole)) {
    throw new HttpsError('permission-denied', 'Only village officials can perform this action.')
  }
  if (!profile || profile.isBlocked !== false || profile.role !== claimRole || profile.villageId !== villageId || !uid) {
    throw new HttpsError('permission-denied', 'Your active village staff profile does not match your access claims.')
  }
}

async function requireActiveStaff(uid: string, villageId: string, claimRole: unknown) {
  const profile = await db.collection('users').doc(uid).get()
  assertActiveStaffProfile(profile.data(), uid, villageId, claimRole)
}

function assertTransition(from: string, to: ReportStatus) {
  const allowed: Record<string, ReportStatus[]> = {
    SUBMITTED: ['ACKNOWLEDGED', 'REJECTED'],
    ACKNOWLEDGED: ['IN_PROGRESS', 'REJECTED'],
    IN_PROGRESS: ['RESOLVED', 'REJECTED'],
  }
  if (!allowed[from]?.includes(to)) {
    throw new HttpsError('failed-precondition', `A report cannot move from ${from} to ${to}.`)
  }
}

export const healthCheck = onRequest({ region }, (_req, res) => {
  res.status(200).json({ ok: true, service: 'GramRakshak API', region })
})

export const syncOfficialNews = onSchedule({
  schedule: 'every 15 minutes',
  timeZone: 'Asia/Kolkata',
  region,
  timeoutSeconds: 60,
  maxInstances: 1,
}, async () => {
  const feedUrl = 'https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=3'
  const response = await fetch(feedUrl, {
    headers: {
      accept: 'application/rss+xml, application/xml, text/xml',
      'user-agent': 'GramRakshakNewsFeed/1.0',
    },
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    throw new Error(`PIB news feed returned HTTP ${response.status}.`)
  }

  const items = parsePibRss(await response.text())
  if (items.length === 0) {
    throw new Error('PIB news feed returned no valid articles.')
  }

  const batch = db.batch()
  for (const item of items) {
    batch.set(db.collection('news').doc(item.id), {
      title: item.title,
      body: item.body,
      category: 'GENERAL',
      sourceId: 'pib-india',
      sourceName: 'Press Information Bureau, Government of India',
      sourceUrl: feedUrl,
      articleUrl: item.articleUrl,
      publishedAt: Timestamp.fromDate(item.publishedAt),
      syncedAt: FieldValue.serverTimestamp(),
    }, { merge: true })
  }
  await batch.commit()

  const retainedItems = await db.collection('news')
    .orderBy('publishedAt', 'desc')
    .limit(500)
    .get()
  if (retainedItems.size > 100) {
    const cleanupBatch = db.batch()
    retainedItems.docs.slice(100).forEach((document) => cleanupBatch.delete(document.ref))
    await cleanupBatch.commit()
  }
})

export const completeCitizenEnrollment = onCall({ region }, async (request) => {
  const uid = requireUid(request)
  const token = request.auth?.token
  const signInProvider = token?.firebase?.sign_in_provider
  const phoneNumber = typeof token?.phone_number === 'string' ? token.phone_number : null
  const email = typeof token?.email === 'string' ? token.email : null
  const isVerifiedPhone = signInProvider === 'phone'
    && typeof phoneNumber === 'string'
    && /^\+[1-9]\d{7,14}$/.test(phoneNumber)
  const isVerifiedGoogleAccount = signInProvider === 'google.com'
    && token?.email_verified === true
    && email !== null
  if (!isVerifiedPhone && !isVerifiedGoogleAccount) {
    throw new HttpsError('permission-denied', 'Verify your phone number or Google account before creating a citizen account.')
  }

  const name = requireText(request.data?.name, 'name', 100)
  const villageName = requireText(request.data?.villageName, 'villageName', 120)
  if (villageName.length < 2) {
    throw new HttpsError('invalid-argument', 'Village name must contain at least two characters.')
  }
  const normalizedVillageName = normalizeVillageName(villageName)
  const newVillageId = `village-${createHash('sha256').update(normalizedVillageName).digest('hex').slice(0, 40)}`
  const claimRole = request.auth?.token.role
  if (claimRole !== undefined && claimRole !== 'CITIZEN') {
    throw new HttpsError('permission-denied', 'Staff accounts cannot be changed through citizen enrollment.')
  }
  const claimedVillageId = request.auth?.token.villageId

  const userRef = db.collection('users').doc(uid)
  const newVillageRef = db.collection('villages').doc(newVillageId)
  const normalizedVillageQuery = db.collection('villages')
    .where('normalizedName', '==', normalizedVillageName)
    .limit(1)
  const legacyVillageQuery = db.collection('villages')
    .where('name', '==', villageName)
    .limit(1)
  let villageId = newVillageId
  let createdVillage = false

  await db.runTransaction(async (transaction) => {
    const [userSnapshot, newVillageSnapshot, normalizedVillageSnapshot, legacyVillageSnapshot] = await Promise.all([
      transaction.get(userRef),
      transaction.get(newVillageRef),
      transaction.get(normalizedVillageQuery),
      transaction.get(legacyVillageQuery),
    ])
    const existing = userSnapshot.data()
    if (existing?.isBlocked === true) {
      throw new HttpsError('permission-denied', 'This account is blocked. Contact your village administrator.')
    }
    if (existing?.role !== undefined && existing.role !== 'CITIZEN') {
      throw new HttpsError('permission-denied', 'Only citizen accounts can use self-enrollment.')
    }
    const matchedVillage = normalizedVillageSnapshot.docs[0]
      ?? legacyVillageSnapshot.docs[0]
      ?? (newVillageSnapshot.exists ? newVillageSnapshot : undefined)
    const resolvedVillageId = matchedVillage?.id ?? newVillageId
    const resolvedVillageRef = matchedVillage?.ref ?? newVillageRef
    if (matchedVillage?.data().isActive === false) {
      throw new HttpsError('failed-precondition', 'This village is not accepting new accounts.')
    }
    if (typeof claimedVillageId === 'string' && claimedVillageId !== resolvedVillageId) {
      throw new HttpsError('failed-precondition', 'Your account is already assigned to a different village.')
    }
    if (typeof existing?.villageId === 'string' && existing.villageId !== resolvedVillageId) {
      throw new HttpsError('failed-precondition', 'Your account is already assigned to a different village.')
    }

    villageId = resolvedVillageId
    createdVillage = !matchedVillage
    if (createdVillage) {
      transaction.create(resolvedVillageRef, {
        villageId: resolvedVillageId,
        name: villageName,
        normalizedName: normalizedVillageName,
        isActive: true,
        escalationMinutes: 5,
        createdBy: uid,
        createdAt: FieldValue.serverTimestamp(),
      })
    }

    transaction.set(userRef, {
      name,
      phone: phoneNumber ?? existing?.phone ?? null,
      email: email ?? existing?.email ?? null,
      role: 'CITIZEN',
      villageId,
      wardId: existing?.wardId ?? null,
      isBlocked: false,
      fakeAlertCount: existing?.fakeAlertCount ?? 0,
      language: existing?.language ?? 'en',
      createdAt: existing?.createdAt ?? FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true })
  })

  await auth.setCustomUserClaims(uid, { role: 'CITIZEN', villageId })
  return { ok: true, role: 'CITIZEN', villageId, createdVillage }
})

export const notifyVillageStaffOnReport = onDocumentCreated({ document: 'reports/{reportId}', region }, async (event) => {
  const report = event.data?.data()
  if (!report || typeof report.villageId !== 'string') return

  const staff = await db.collection('users')
    .where('villageId', '==', report.villageId)
    .where('role', 'in', staffRoles)
    .where('isBlocked', '==', false)
    .limit(100)
    .get()
  const reportId = event.params.reportId
  await Promise.all(staff.docs.map(async (staffProfile) => {
    const notificationRef = db.collection('notifications').doc(`${reportId}_${staffProfile.id}`)
    await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(notificationRef)
      if (existing.exists) return
      transaction.create(notificationRef, {
        userId: staffProfile.id,
        reportId,
        title: report.type === 'EMERGENCY' ? 'New emergency report' : 'New village complaint',
        detail: report.description || 'A new report needs review.',
        read: false,
        createdAt: FieldValue.serverTimestamp(),
      })
    })
  }))
})

export const updateReportStatus = onCall({ region }, async (request) => {
  const uid = requireUid(request)
  const reportId = requireText(request.data?.reportId, 'reportId', 128)
  const nextStatus = request.data?.status
  const note = request.data?.note
  if (typeof nextStatus !== 'string' || !reportStatuses.includes(nextStatus as ReportStatus)) {
    throw new HttpsError('invalid-argument', 'Choose a valid report status.')
  }
  if (note !== undefined && (typeof note !== 'string' || note.trim().length > 500)) {
    throw new HttpsError('invalid-argument', 'The update note must be at most 500 characters.')
  }

  const villageId = request.auth?.token.villageId
  if (typeof villageId !== 'string' || villageId.length === 0) {
    throw new HttpsError('permission-denied', 'Your account is not assigned to a village.')
  }
  const reportRef = db.collection('reports').doc(reportId)
  const staffRef = db.collection('users').doc(uid)
  const historyRef = reportRef.collection('history').doc()
  const auditRef = db.collection('auditLogs').doc()
  const notificationRef = db.collection('notifications').doc()

  await db.runTransaction(async (transaction) => {
    const [reportSnapshot, staffSnapshot] = await Promise.all([
      transaction.get(reportRef),
      transaction.get(staffRef),
    ])
    assertActiveStaffProfile(staffSnapshot.data(), uid, villageId, request.auth?.token.role)
    if (!reportSnapshot.exists) throw new HttpsError('not-found', 'Report not found.')
    const report = reportSnapshot.data()
    if (!report || report.villageId !== villageId) {
      throw new HttpsError('permission-denied', 'This report is outside your village.')
    }

    const previousStatus = report.status
    assertTransition(previousStatus, nextStatus as ReportStatus)

    const now = FieldValue.serverTimestamp()
    transaction.update(reportRef, {
      status: nextStatus,
      updatedAt: now,
      updatedBy: uid,
      ...(nextStatus === 'RESOLVED' ? { resolvedAt: now } : {}),
    })
    transaction.set(historyRef, {
      action: 'STATUS_CHANGED',
      fromStatus: previousStatus,
      toStatus: nextStatus,
      actorId: uid,
      note: typeof note === 'string' ? note.trim() : '',
      createdAt: now,
    })
    transaction.set(notificationRef, {
      userId: report.createdBy,
      reportId,
      title: 'Report status updated',
      detail: `Your report is now ${String(nextStatus).replaceAll('_', ' ').toLowerCase()}.`,
      read: false,
      createdAt: now,
    })
    transaction.set(auditRef, {
      actorId: uid,
      action: 'REPORT_STATUS_CHANGED',
      reportId,
      villageId,
      fromStatus: previousStatus,
      toStatus: nextStatus,
      createdAt: now,
    })
  })

  return { ok: true, reportId, status: nextStatus }
})

export const assignReport = onCall({ region }, async (request) => {
  const uid = requireUid(request)
  const reportId = requireText(request.data?.reportId, 'reportId', 128)
  const assignedTo = requireText(request.data?.assignedTo, 'assignedTo', 128)
  const villageId = request.auth?.token.villageId
  if (typeof villageId !== 'string' || villageId.length === 0) {
    throw new HttpsError('permission-denied', 'Your account is not assigned to a village.')
  }
  const reportRef = db.collection('reports').doc(reportId)
  const staffRef = db.collection('users').doc(uid)
  const assigneeRef = db.collection('users').doc(assignedTo)
  const historyRef = reportRef.collection('history').doc()
  const auditRef = db.collection('auditLogs').doc()
  const assigneeNotificationRef = db.collection('notifications').doc()
  const citizenNotificationRef = db.collection('notifications').doc()

  await db.runTransaction(async (transaction) => {
    const [reportSnapshot, assigneeSnapshot, staffSnapshot] = await Promise.all([
      transaction.get(reportRef),
      transaction.get(assigneeRef),
      transaction.get(staffRef),
    ])
    assertActiveStaffProfile(staffSnapshot.data(), uid, villageId, request.auth?.token.role)
    if (!reportSnapshot.exists) throw new HttpsError('not-found', 'Report not found.')
    const report = reportSnapshot.data()
    const assignee = assigneeSnapshot.data()
    if (!report || report.villageId !== villageId) {
      throw new HttpsError('permission-denied', 'This report is outside your village.')
    }
    if (!assigneeSnapshot.exists || !assignee || !staffRoles.includes(assignee.role)
      || assignee.isBlocked !== false || assignee.villageId !== villageId) {
      throw new HttpsError('invalid-argument', 'Choose an active staff member from your village.')
    }
    if (report.assignedTo === assignedTo) {
      throw new HttpsError('already-exists', 'This report is already assigned to that staff member.')
    }

    const now = FieldValue.serverTimestamp()
    transaction.update(reportRef, { assignedTo, assignedBy: uid, assignedAt: now, updatedAt: now })
    transaction.set(historyRef, {
      action: 'ASSIGNED',
      fromAssignee: report.assignedTo ?? null,
      toAssignee: assignedTo,
      actorId: uid,
      createdAt: now,
    })
    transaction.set(assigneeNotificationRef, {
      userId: assignedTo,
      reportId,
      title: 'Report assigned to you',
      detail: report.description || 'A village report needs your attention.',
      read: false,
      createdAt: now,
    })
    if (report.createdBy !== assignedTo) {
      transaction.set(citizenNotificationRef, {
        userId: report.createdBy,
        reportId,
        title: 'A responder was assigned',
        detail: 'A village staff member is handling your report.',
        read: false,
        createdAt: now,
      })
    }
    transaction.set(auditRef, {
      actorId: uid,
      action: 'REPORT_ASSIGNED',
      reportId,
      villageId,
      assignedTo,
      createdAt: now,
    })
  })

  return { ok: true, reportId, assignedTo }
})

export const provisionVillageUser = onCall({ region }, async (request) => {
  const uid = requireUid(request)
  const villageId = request.auth?.token.villageId
  const claimRole = request.auth?.token.role
  if (typeof villageId !== 'string' || claimRole !== 'ADMIN') {
    throw new HttpsError('permission-denied', 'Only a village administrator can provision accounts.')
  }
  await requireActiveStaff(uid, villageId, claimRole)

  const phoneNumber = requireText(request.data?.phoneNumber, 'phoneNumber', 20)
  if (!/^\+[1-9]\d{7,14}$/.test(phoneNumber)) {
    throw new HttpsError('invalid-argument', 'Enter a phone number in international format.')
  }
  const name = requireText(request.data?.name, 'name', 100)
  const role = request.data?.role
  if (role !== 'CITIZEN' && role !== 'OFFICIAL') {
    throw new HttpsError('invalid-argument', 'Choose CITIZEN or OFFICIAL.')
  }
  const wardId = request.data?.wardId
  if (wardId !== undefined && wardId !== null && (typeof wardId !== 'string' || wardId.length > 100)) {
    throw new HttpsError('invalid-argument', 'Ward must be a valid ward ID.')
  }

  let target
  try {
    target = await auth.getUserByPhoneNumber(phoneNumber)
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'auth/user-not-found') {
      throw new HttpsError('failed-precondition', 'The user must first sign in once with this phone number.')
    }
    throw error
  }

  const targetRef = db.collection('users').doc(target.uid)
  const adminRef = db.collection('users').doc(uid)
  const villageRef = db.collection('villages').doc(villageId)
  const auditRef = db.collection('auditLogs').doc()
  const [adminSnapshot, villageSnapshot, targetSnapshot] = await Promise.all([
    adminRef.get(),
    villageRef.get(),
    targetRef.get(),
  ])
  const adminProfile = adminSnapshot.data()
  if (!adminSnapshot.exists || !adminProfile || adminProfile.role !== 'ADMIN'
    || adminProfile.isBlocked !== false || adminProfile.villageId !== villageId) {
    throw new HttpsError('permission-denied', 'Your administrator profile is not active.')
  }
  if (!villageSnapshot.exists) throw new HttpsError('failed-precondition', 'The village must be configured before provisioning accounts.')
  if (targetSnapshot.data()?.role === 'ADMIN') {
    throw new HttpsError('failed-precondition', 'Administrator accounts cannot be changed through this action.')
  }

  await auth.setCustomUserClaims(target.uid, { role, villageId })
  const now = FieldValue.serverTimestamp()
  const batch = db.batch()
  batch.set(targetRef, {
    name,
    phone: phoneNumber,
    role,
    villageId,
    wardId: typeof wardId === 'string' && wardId.length > 0 ? wardId : null,
    isBlocked: false,
    fakeAlertCount: targetSnapshot.data()?.fakeAlertCount ?? 0,
    language: targetSnapshot.data()?.language ?? 'en',
    createdAt: targetSnapshot.data()?.createdAt ?? now,
    provisionedBy: uid,
    updatedAt: now,
  }, { merge: true })
  batch.set(auditRef, {
    actorId: uid,
    action: 'USER_PROVISIONED',
    targetUid: target.uid,
    villageId,
    role,
    createdAt: now,
  })
  await batch.commit()

  return { ok: true, uid: target.uid, role, villageId }
})
