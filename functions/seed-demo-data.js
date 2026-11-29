import admin from 'firebase-admin'

const projectId = 'demo-project'
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080'
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= '127.0.0.1:9099'

admin.initializeApp({ projectId })

const db = admin.firestore()
const auth = admin.auth()

const village = {
  villageId: 'village-1',
  name: 'Pimpalgaon',
  normalizedName: 'pimpalgaon',
  taluka: 'Shirur',
  district: 'Pune',
  state: 'Maharashtra',
  location: { lat: 18.52, lng: 73.86 },
  escalationMinutes: 5,
  createdAt: admin.firestore.FieldValue.serverTimestamp(),
}

const members = [
  { phone: '+16505550101', name: 'Demo Administrator', role: 'ADMIN', wardId: null, language: 'en' },
  { phone: '+16505550102', name: 'Demo Village Official', role: 'OFFICIAL', wardId: 'ward-12', language: 'en' },
  { phone: '+16505550103', name: 'Demo Citizen', role: 'CITIZEN', wardId: 'ward-12', language: 'en' },
]

const reports = [
  {
    id: 'demo-emergency-1',
    villageId: 'village-1',
    wardId: 'ward-12',
    type: 'EMERGENCY',
    category: 'FIRE',
    description: 'Fire reported near the market lane; smoke visible from the bus stand.',
    location: { lat: 18.5204, lng: 73.8567 },
    addressText: 'Market lane, Pimpalgaon',
    status: 'SUBMITTED',
    priority: 'CRITICAL',
    isAnonymous: false,
    createdByPhone: '+16505550103',
  },
  {
    id: 'demo-complaint-1',
    villageId: 'village-1',
    wardId: 'ward-7',
    type: 'COMPLAINT',
    category: 'WATER',
    description: 'Water supply has been unavailable near the school for three days.',
    location: { lat: 18.5185, lng: 73.8545 },
    addressText: 'School road, Pimpalgaon',
    status: 'ACKNOWLEDGED',
    priority: 'MEDIUM',
    isAnonymous: false,
    createdByPhone: '+16505550103',
  },
]

async function getOrCreateUser(phoneNumber) {
  try {
    return await auth.getUserByPhoneNumber(phoneNumber)
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error
    return auth.createUser({ phoneNumber })
  }
}

async function seed() {
  await db.collection('villages').doc('village-1').set(village, { merge: true })

  const usersByPhone = new Map()
  for (const member of members) {
    const user = await getOrCreateUser(member.phone)
    await db.collection('users').doc(user.uid).set({
      name: member.name,
      phone: member.phone,
      role: member.role,
      villageId: 'village-1',
      wardId: member.wardId,
      isBlocked: false,
      fakeAlertCount: 0,
      language: member.language,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true })
    usersByPhone.set(member.phone, user)
  }

  for (const report of reports) {
    const citizen = usersByPhone.get(report.createdByPhone)
    await db.collection('reports').doc(report.id).set({
      ...report,
      createdBy: citizen.uid,
      assignedTo: null,
      isFlagged: false,
      flagReason: null,
      mediaUrls: [],
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    }, { merge: true })
  }

  console.log('Demo data seeded in the Firebase emulators.')
  console.log('Test accounts: +16505550101 (admin), +16505550102 (official), +16505550103 (citizen).')
  console.log('Retrieve each verification code from the Auth emulator output.')
}

seed().catch((error) => {
  console.error('Demo seed failed:', error)
  process.exitCode = 1
})
