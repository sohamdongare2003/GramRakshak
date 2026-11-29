import { create } from 'zustand'

const initialState = {
  user: {
    name: 'Asha Patil',
    role: 'CITIZEN',
    villageId: 'village-1',
  },
  reports: [
    { id: 'r1', title: 'Fire at market lane', status: 'Escalated', severity: 'Critical', ward: 'Ward 12', time: '2 mins ago' },
    { id: 'r2', title: 'Streetlight outage', status: 'Assigned', severity: 'Medium', ward: 'Ward 4', time: '18 mins ago' },
    { id: 'r3', title: 'Water pipe leakage', status: 'Resolved', severity: 'Low', ward: 'Ward 7', time: '1 hour ago' },
  ],
  notifications: [
    { id: 1, title: 'Responder assigned', detail: 'Fire crew is 5 minutes away', read: false },
    { id: 2, title: 'Complaint acknowledged', detail: 'Ward official marked water issue under review', read: false },
    { id: 3, title: 'Update shared', detail: 'Streetlight repair started at market square', read: true },
  ],
}

export const useAppStore = create((set) => ({
  ...initialState,
  setUser: (user) => set({ user }),
  setReports: (reports) => set({ reports }),
  setNotifications: (notifications) => set({ notifications }),
  markNotificationRead: (id) =>
    set((state) => ({
      notifications: state.notifications.map((notification) =>
        notification.id === id ? { ...notification, read: true } : notification,
      ),
    })),
}))
