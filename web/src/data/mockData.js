export const mockStats = [
  { label: 'Reports resolved today', value: '184', detail: '+28% vs weekly avg' },
  { label: 'Average response time', value: '6m 42s', detail: 'Across village network' },
  { label: 'Active responders', value: '23', detail: 'On duty this hour' },
]

export const mockFeatures = [
  {
    title: 'One-tap SOS',
    icon: 'Siren',
    text: 'Citizen emergencies trigger a rapid escalation flow with live village response.',
  },
  {
    title: 'Live dispatch',
    icon: 'ShieldCheck',
    text: 'Officials and volunteers receive updates in real time and assign cases instantly.',
  },
  {
    title: 'Map-aware tracking',
    icon: 'MapPinned',
    text: 'Every complaint and emergency is linked to precise location data and dashboards.',
  },
]

export const mockWorkflow = [
  'Citizen reports an emergency or issue in seconds with a mobile-first workflow.',
  'Ward staff acknowledge and assign the case to the right responder or official.',
  'Status updates and resolutions are shared back to the village through transparent tracking.',
]

export const mockHomeCards = [
  { label: 'Active SOS', value: '7', tone: 'danger' },
  { label: 'Open complaints', value: '18', tone: 'warning' },
  { label: 'Resolved this month', value: '92%', tone: 'success' },
]

export const mockReportFeed = [
  { title: 'Fire at market lane', status: 'Escalated', meta: 'Ward 12 • 2 mins ago', tone: 'danger' },
  { title: 'Streetlight outage', status: 'Assigned', meta: 'Ward 4 • 18 mins ago', tone: 'warning' },
  { title: 'Water pipe leakage', status: 'Resolved', meta: 'Ward 7 • 1 hour ago', tone: 'success' },
]

export const mockCitizenReports = [
  { title: 'Main road waterlogging', city: 'Pimpalgaon', status: 'In progress', time: 'Today, 9:12 AM' },
  { title: 'Broken transformer near school', city: 'Shivajinagar', status: 'Submitted', time: 'Today, 7:30 AM' },
  { title: 'Drain cleaning required', city: 'Market road', status: 'Assigned', time: 'Yesterday' },
]

export const mockNotifications = [
  { id: 1, title: 'Responder assigned', detail: 'Fire crew is 5 minutes away', read: false },
  { id: 2, title: 'Complaint acknowledged', detail: 'Ward official marked water issue under review', read: false },
  { id: 3, title: 'Update shared', detail: 'Streetlight repair started at market square', read: true },
]
