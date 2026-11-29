import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { collection, getDocs, query, serverTimestamp, where } from 'firebase/firestore'
import { ref, uploadBytes } from 'firebase/storage'

const __dirname = dirname(fileURLToPath(import.meta.url))
const projectId = 'demo-project'

const permissiveRules = `
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if true;
    }
  }
}`

async function createEnv(rules = readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8')) {
  return initializeTestEnvironment({
    projectId,
    firestore: {
      rules,
      host: '127.0.0.1',
      port: 8080,
    },
    storage: {
      rules: readFileSync(resolve(__dirname, '../../storage.rules'), 'utf8'),
      host: '127.0.0.1',
      port: 9199,
    },
  })
}

const reportData = (createdBy: string, villageId = 'village-1') => ({
  villageId,
  type: 'EMERGENCY',
  category: 'FIRE',
  description: 'Smoke in the market',
  location: { lat: 18.5, lng: 73.8 },
  addressText: 'Main market',
  status: 'SUBMITTED',
  priority: 'HIGH',
  isAnonymous: false,
  createdBy,
  assignedTo: null,
  isFlagged: false,
  flagReason: null,
  mediaUrls: [],
  createdAt: new Date(),
})

async function seedUser(
  env: Awaited<ReturnType<typeof createEnv>>,
  uid: string,
  isBlocked = false,
  villageId = 'village-1',
  role = 'CITIZEN',
) {
  await env.withSecurityRulesDisabled(async (context) => {
    await context.firestore().collection('users').doc(uid).set({
      name: 'Test Citizen',
      phone: '+919876543210',
      role,
      villageId,
      isBlocked,
      fakeAlertCount: 0,
      language: 'en',
    })
  })
}

describe('firestore rules', () => {
  it('lets a verified user create a citizen profile and new village together', async () => {
    const env = await createEnv()
    const db = env.authenticatedContext('citizen-new', {
      phone_number: '+919876543210',
      firebase: { sign_in_provider: 'phone' },
    }).firestore()
    const batch = db.batch()
    const villageId = `v-${'a'.repeat(64)}`
    batch.set(db.collection('villages').doc(villageId), {
      villageId,
      name: 'New Village',
      normalizedName: 'new village',
      isActive: true,
      escalationMinutes: 5,
      createdBy: 'citizen-new',
      createdAt: serverTimestamp(),
    })
    batch.set(db.collection('users').doc('citizen-new'), {
      name: 'New Citizen',
      phone: '+919876543210',
      email: null,
      role: 'CITIZEN',
      villageId,
      wardId: null,
      isBlocked: false,
      fakeAlertCount: 0,
      language: 'en',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })

    await assertSucceeds(batch.commit())
    await env.cleanup()
  })

  it('denies a self-enrolled account from assigning itself a staff role', async () => {
    const env = await createEnv()
    const db = env.authenticatedContext('citizen-new', {
      phone_number: '+919876543210',
      firebase: { sign_in_provider: 'phone' },
    }).firestore()

    await assertFails(db.collection('users').doc('citizen-new').set({
      name: 'Fake Administrator',
      phone: '+919876543210',
      email: null,
      role: 'ADMIN',
      villageId: 'village-1',
      wardId: null,
      isBlocked: false,
      fakeAlertCount: 0,
      language: 'en',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }))
    await env.cleanup()
  })

  it('denies a citizen from creating a report outside their village', async () => {
    const env = await createEnv()
    await seedUser(env, 'citizen-1', false, 'village-2')
    const db = env.authenticatedContext('citizen-1', { role: 'CITIZEN', villageId: 'village-2' }).firestore()

    await assertFails(db.collection('reports').doc('report-1').set(reportData('citizen-1')))

    await env.cleanup()
  })

  it('allows an unblocked citizen to create a report in their village', async () => {
    const env = await createEnv()
    await seedUser(env, 'citizen-1')
    const db = env.authenticatedContext('citizen-1', { role: 'CITIZEN', villageId: 'village-1' }).firestore()

    await assertSucceeds(db.collection('reports').doc('report-1').set(reportData('citizen-1')))

    await env.cleanup()
  })

  it('denies a blocked citizen from creating a report', async () => {
    const env = await createEnv()
    await seedUser(env, 'citizen-1', true)
    const db = env.authenticatedContext('citizen-1', { role: 'CITIZEN', villageId: 'village-1' }).firestore()

    await assertFails(db.collection('reports').doc('report-1').set(reportData('citizen-1')))

    await env.cleanup()
  })

  it('denies report creation until a user profile exists', async () => {
    const env = await createEnv()
    const db = env.authenticatedContext('citizen-1', { role: 'CITIZEN', villageId: 'village-1' }).firestore()

    await assertFails(db.collection('reports').doc('report-1').set(reportData('citizen-1')))

    await env.cleanup()
  })

  it('lets citizens query their reports without a composite index', async () => {
    const seedEnv = await createEnv(permissiveRules)
    await seedEnv.unauthenticatedContext().firestore().collection('reports').doc('report-1').set(reportData('citizen-1'))
    await seedEnv.cleanup()

    const env = await createEnv()
    await seedUser(env, 'citizen-1')
    const db = env.authenticatedContext('citizen-1').firestore()
    const ownReports = query(collection(db, 'reports'), where('createdBy', '==', 'citizen-1'))

    const snapshot = await assertSucceeds(getDocs(ownReports))
    if (snapshot.size !== 1) throw new Error(`Expected one own report, received ${snapshot.size}.`)

    await env.cleanup()
  })

  it('lets everyone read official news and denies client writes', async () => {
    const seedEnv = await createEnv(permissiveRules)
    await seedEnv.unauthenticatedContext().firestore().collection('news').doc('public-news').set({
      title: 'Official update',
      body: 'An official update for the community.',
      sourceId: 'pib-india',
      sourceName: 'Press Information Bureau, Government of India',
      articleUrl: 'https://pib.gov.in/PressReleasePage.aspx?PRID=123',
      publishedAt: new Date(),
      syncedAt: new Date(),
    })
    await seedEnv.cleanup()

    const env = await createEnv()
    const publicDb = env.unauthenticatedContext().firestore()
    const publicNews = await assertSucceeds(getDocs(collection(publicDb, 'news')))
    if (publicNews.size !== 1) {
      throw new Error('Public homepage could not read published news.')
    }

    await seedUser(env, 'global-admin', false, 'village-1', 'ADMIN')
    await seedUser(env, 'citizen-news', false, 'village-1')
    const adminDb = env.authenticatedContext('global-admin').firestore()
    const adminNewsRef = adminDb.collection('news').doc('admin-news')
    await assertFails(adminNewsRef.set({
      title: 'Village health camp',
      body: 'This client-written post must not be published.',
    }))
    const publicNewsRef = publicDb.collection('news').doc('public-news')
    await assertFails(publicNewsRef.update({ title: 'Tampered official update' }))
    await assertFails(publicNewsRef.delete())
    const citizenDb = env.authenticatedContext('citizen-news').firestore()
    await assertFails(citizenDb.collection('news').add({
      title: 'Untrusted post',
      body: 'This post should not be published by a citizen account.',
    }))
    await env.cleanup()
  })

  it('lets a global admin read reports across villages without granting global user reads', async () => {
    const seedEnv = await createEnv(permissiveRules)
    const seedDb = seedEnv.unauthenticatedContext().firestore()
    const suffix = Date.now().toString()
    const adminUid = `admin-global-${suffix}`
    const firstCitizenUid = `citizen-global-a-${suffix}`
    const secondCitizenUid = `citizen-global-b-${suffix}`
    const firstVillageId = `village-global-a-${suffix}`
    const secondVillageId = `village-global-b-${suffix}`
    const firstReportId = `report-global-a-${suffix}`
    const secondReportId = `report-global-b-${suffix}`
    await seedDb.collection('reports').doc(firstReportId).set(reportData(firstCitizenUid, firstVillageId))
    await seedDb.collection('reports').doc(secondReportId).set(reportData(secondCitizenUid, secondVillageId))
    await seedEnv.cleanup()

    const env = await createEnv()
    await seedUser(env, adminUid, false, firstVillageId, 'ADMIN')
    await seedUser(env, firstCitizenUid, false, firstVillageId)
    await seedUser(env, secondCitizenUid, false, secondVillageId)
    const db = env.authenticatedContext(adminUid).firestore()
    const reportSnapshot = await assertSucceeds(getDocs(collection(db, 'reports')))
    const reportIds = new Set(reportSnapshot.docs.map((document) => document.id))

    if (!reportIds.has(firstReportId) || !reportIds.has(secondReportId)) {
      throw new Error('Global admin could not read reports across both villages.')
    }
    await assertFails(getDocs(collection(db, 'users')))
    await env.cleanup()
  })

  it('denies a village official a cross-village report query', async () => {
    const seedEnv = await createEnv(permissiveRules)
    const seedDb = seedEnv.unauthenticatedContext().firestore()
    await seedDb.collection('reports').doc('report-village-1').set(reportData('citizen-1', 'village-1'))
    await seedDb.collection('reports').doc('report-village-2').set(reportData('citizen-2', 'village-2'))
    await seedEnv.cleanup()

    const env = await createEnv()
    await seedUser(env, 'official-1', false, 'village-1', 'OFFICIAL')
    const db = env.authenticatedContext('official-1').firestore()

    await assertFails(getDocs(collection(db, 'reports')))
    await assertFails(db.collection('reports').doc('report-village-2').update({
      status: 'ACKNOWLEDGED',
      updatedAt: serverTimestamp(),
      updatedBy: 'official-1',
    }))
    await env.cleanup()
  })

  it('lets a global admin resolve a report across villages with history and notification', async () => {
    const seedEnv = await createEnv(permissiveRules)
    const seedDb = seedEnv.unauthenticatedContext().firestore()
    await seedDb.collection('reports').doc('global-admin-report').set({
      ...reportData('citizen-village-2', 'village-2'),
      status: 'IN_PROGRESS',
    })
    await seedDb.collection('emergencyAlerts').doc('global-admin-report').set({
      reportId: 'global-admin-report',
      category: 'FIRE',
      status: 'IN_PROGRESS',
      createdAt: new Date(),
    })
    await seedEnv.cleanup()

    const env = await createEnv()
    await seedUser(env, 'global-admin-1', false, 'village-1', 'ADMIN')
    await seedUser(env, 'citizen-village-2', false, 'village-2')
    const db = env.authenticatedContext('global-admin-1').firestore()
    const report = db.collection('reports').doc('global-admin-report')
    const timestamp = serverTimestamp()
    const batch = db.batch()
    batch.update(report, {
      status: 'RESOLVED',
      updatedAt: timestamp,
      updatedBy: 'global-admin-1',
      resolvedAt: timestamp,
    })
    batch.delete(db.collection('emergencyAlerts').doc('global-admin-report'))
    batch.set(report.collection('history').doc('global-admin-history'), {
      action: 'STATUS_CHANGED',
      fromStatus: 'IN_PROGRESS',
      toStatus: 'RESOLVED',
      actorId: 'global-admin-1',
      note: '',
      createdAt: timestamp,
    })
    batch.set(db.collection('notifications').doc('global-admin-notice'), {
      userId: 'citizen-village-2',
      reportId: 'global-admin-report',
      villageId: 'village-2',
      title: 'Report status updated',
      detail: 'Your report is now resolved.',
      read: false,
      createdAt: timestamp,
    })

    await assertSucceeds(batch.commit())
    await env.cleanup()
  })

  it('publishes only a minimal live alert when a citizen creates an SOS report', async () => {
    const env = await createEnv()
    await seedUser(env, 'sos-citizen')
    const db = env.authenticatedContext('sos-citizen').firestore()
    const reportId = 'public-sos-report'
    const report = db.collection('reports').doc(reportId)
    const timestamp = serverTimestamp()
    const batch = db.batch()
    batch.set(report, {
      ...reportData('sos-citizen'),
      type: 'EMERGENCY',
      status: 'SUBMITTED',
      createdAt: timestamp,
    })
    batch.set(db.collection('emergencyAlerts').doc(reportId), {
      reportId,
      category: 'FIRE',
      status: 'SUBMITTED',
      createdAt: timestamp,
    })

    await assertSucceeds(batch.commit())

    const publicDb = env.unauthenticatedContext().firestore()
    const alerts = await assertSucceeds(getDocs(collection(publicDb, 'emergencyAlerts')))
    if (alerts.docs.length !== 1) {
      throw new Error('Public live alert feed did not contain the new SOS.')
    }
    const alertFields = Object.keys(alerts.docs[0].data()).sort().join(',')
    if (alertFields !== 'category,createdAt,reportId,status') {
      throw new Error(`Public live alert exposed unexpected fields: ${alertFields}`)
    }
    await assertFails(getDocs(collection(publicDb, 'reports')))
    await assertFails(publicDb.collection('emergencyAlerts').doc('forged-alert').set({
      reportId: 'forged-alert',
      category: 'FIRE',
      status: 'SUBMITTED',
      createdAt: serverTimestamp(),
    }))
    await env.cleanup()
  })

  it('lets a global admin assign a cross-village report to themselves', async () => {
    const seedEnv = await createEnv(permissiveRules)
    await seedEnv.unauthenticatedContext().firestore()
      .collection('reports').doc('global-admin-assignment')
      .set(reportData('citizen-village-2', 'village-2'))
    await seedEnv.cleanup()

    const env = await createEnv()
    await seedUser(env, 'global-admin-1', false, 'village-1', 'ADMIN')
    await seedUser(env, 'citizen-village-2', false, 'village-2')
    const db = env.authenticatedContext('global-admin-1').firestore()
    const report = db.collection('reports').doc('global-admin-assignment')
    const timestamp = serverTimestamp()
    const batch = db.batch()
    batch.update(report, {
      assignedTo: 'global-admin-1',
      assignedBy: 'global-admin-1',
      assignedAt: timestamp,
      updatedAt: timestamp,
    })
    batch.set(report.collection('history').doc('global-admin-assignment-history'), {
      action: 'ASSIGNED',
      fromAssignee: null,
      toAssignee: 'global-admin-1',
      actorId: 'global-admin-1',
      createdAt: timestamp,
    })
    batch.set(db.collection('notifications').doc('global-admin-assignment-user-notice'), {
      userId: 'global-admin-1',
      reportId: 'global-admin-assignment',
      villageId: 'village-2',
      title: 'Report assigned to you',
      detail: 'A village report needs your attention.',
      read: false,
      createdAt: timestamp,
    })
    batch.set(db.collection('notifications').doc('global-admin-assignment-citizen-notice'), {
      userId: 'citizen-village-2',
      reportId: 'global-admin-assignment',
      villageId: 'village-2',
      title: 'A responder was assigned',
      detail: 'An administrator is handling your report.',
      read: false,
      createdAt: timestamp,
    })

    await assertSucceeds(batch.commit())
    await env.cleanup()
  })

  it('denies a citizen from changing trusted profile fields', async () => {
    const env = await createEnv()
    await seedUser(env, 'citizen-1')
    const db = env.authenticatedContext('citizen-1', { role: 'CITIZEN', villageId: 'village-1' }).firestore()

    await assertFails(db.collection('users').doc('citizen-1').update({ role: 'ADMIN' }))
    await assertFails(db.collection('users').doc('citizen-1').update({ villageId: 'village-2' }))

    await env.cleanup()
  })

  it('lets a recipient mark a notification as read but not rewrite its content', async () => {
    const seedEnv = await createEnv(permissiveRules)
    await seedEnv.unauthenticatedContext().firestore().collection('notifications').doc('notice-1').set({
      userId: 'citizen-1',
      title: 'Report updated',
      detail: 'Your report was acknowledged.',
      read: false,
    })
    await seedEnv.cleanup()

    const env = await createEnv()
    const db = env.authenticatedContext('citizen-1').firestore()
    const notification = db.collection('notifications').doc('notice-1')

    await assertSucceeds(notification.update({ read: true }))
    await assertFails(notification.update({ detail: 'Changed notification' }))

    await env.cleanup()
  })

  it('denies a citizen from updating report status directly', async () => {
    const seedEnv = await createEnv(permissiveRules)
    const seedDb = seedEnv.unauthenticatedContext().firestore()

    await seedDb.collection('reports').doc('report-1').set(reportData('citizen-1'))

    await seedEnv.cleanup()

    const env = await createEnv()
    await seedUser(env, 'citizen-1')
    const citizenDb = env.authenticatedContext('citizen-1', { role: 'CITIZEN', villageId: 'village-1' }).firestore()

    await assertFails(citizenDb.collection('reports').doc('report-1').update({ status: 'ACKNOWLEDGED' }))
    await env.cleanup()
  })

  it('lets a report owner attach one image URL without changing other report fields', async () => {
    const seedEnv = await createEnv(permissiveRules)
    await seedEnv.unauthenticatedContext().firestore()
      .collection('reports').doc('report-with-photo')
      .set(reportData('photo-owner'))
    await seedEnv.cleanup()

    const env = await createEnv()
    await seedUser(env, 'photo-owner')
    await seedUser(env, 'other-citizen')
    const ownerDb = env.authenticatedContext('photo-owner').firestore()
    const report = ownerDb.collection('reports').doc('report-with-photo')
    await assertSucceeds(report.update({ mediaUrls: ['https://firebasestorage.googleapis.com/evidence-token'] }))
    await assertFails(report.update({ mediaUrls: ['https://firebasestorage.googleapis.com/another-token'] }))

    const otherDb = env.authenticatedContext('other-citizen').firestore()
    await assertFails(otherDb.collection('reports').doc('report-with-photo').update({
      mediaUrls: ['https://firebasestorage.googleapis.com/forged-token'],
    }))
    await env.cleanup()
  })

  it('lets village staff update a report and write its history and notification', async () => {
    const seedEnv = await createEnv(permissiveRules)
    const seedDb = seedEnv.unauthenticatedContext().firestore()
    await seedDb.collection('reports').doc('report-1').set(reportData('citizen-1'))
    await seedDb.collection('emergencyAlerts').doc('report-1').set({
      reportId: 'report-1',
      category: 'FIRE',
      status: 'SUBMITTED',
      createdAt: new Date(),
    })
    await seedEnv.cleanup()

    const env = await createEnv()
    await seedUser(env, 'official-1', false, 'village-1', 'OFFICIAL')
    await seedUser(env, 'citizen-1')
    const db = env.authenticatedContext('official-1').firestore()
    const report = db.collection('reports').doc('report-1')
    await assertSucceeds(report.get())
    const timestamp = serverTimestamp()
    const batch = db.batch()
    batch.update(report, {
      status: 'ACKNOWLEDGED',
      updatedAt: timestamp,
      updatedBy: 'official-1',
    })
    batch.update(db.collection('emergencyAlerts').doc('report-1'), { status: 'ACKNOWLEDGED' })
    batch.set(report.collection('history').doc('event-1'), {
      action: 'STATUS_CHANGED',
      fromStatus: 'SUBMITTED',
      toStatus: 'ACKNOWLEDGED',
      actorId: 'official-1',
      note: '',
      createdAt: timestamp,
    })
    batch.set(db.collection('notifications').doc('status-notice-1'), {
      userId: 'citizen-1',
      reportId: 'report-1',
      villageId: 'village-1',
      title: 'Report status updated',
      detail: 'Your report is now acknowledged.',
      read: false,
      createdAt: timestamp,
    })
    await assertSucceeds(batch.commit())
    await assertFails(db.collection('notifications').doc('cross-village-notice').set({
      userId: 'citizen-1',
      reportId: 'report-1',
      villageId: 'village-2',
      title: 'Report status updated',
      detail: 'Your report is now acknowledged.',
      read: false,
      createdAt: serverTimestamp(),
    }))
    await env.cleanup()
  })

  it('lets a village admin promote a member but not modify another village', async () => {
    const env = await createEnv()
    await seedUser(env, 'admin-1', false, 'village-1', 'ADMIN')
    await seedUser(env, 'member-1')
    await seedUser(env, 'other-village-member', false, 'village-2')
    const db = env.authenticatedContext('admin-1').firestore()

    await assertSucceeds(db.collection('users').doc('member-1').update({
      role: 'OFFICIAL',
      wardId: 'ward-1',
      updatedAt: serverTimestamp(),
    }))
    await assertFails(db.collection('users').doc('other-village-member').update({
      role: 'OFFICIAL',
      wardId: null,
      updatedAt: serverTimestamp(),
    }))

    await env.cleanup()
  })
})

describe('storage rules', () => {
  it('allows an unblocked citizen to upload an image to their village report path', async () => {
    const env = await createEnv()
    await seedUser(env, 'citizen-1')
    const storage = env.authenticatedContext('citizen-1', { role: 'CITIZEN', villageId: 'village-1' }).storage()
    const image = new Blob(['test image'], { type: 'image/png' })

    await assertSucceeds(uploadBytes(
      ref(storage, 'reports/village-1/report-1/evidence.png'),
      image,
      { customMetadata: { creatorUid: 'citizen-1' } },
    ))

    await env.cleanup()
  })

  it('denies a blocked citizen from uploading report media', async () => {
    const env = await createEnv()
    await seedUser(env, 'citizen-1', true)
    const storage = env.authenticatedContext('citizen-1', { role: 'CITIZEN', villageId: 'village-1' }).storage()
    const image = new Blob(['test image'], { type: 'image/png' })

    await assertFails(uploadBytes(
      ref(storage, 'reports/village-1/report-1/evidence.png'),
      image,
      { customMetadata: { creatorUid: 'citizen-1' } },
    ))

    await env.cleanup()
  })
})
