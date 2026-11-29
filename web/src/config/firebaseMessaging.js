import { getMessaging, onMessage } from 'firebase/messaging'
import { app } from './firebase'

export const messaging = getMessaging(app)

export const subscribeToForegroundMessages = () => {
  if (!('Notification' in window)) return undefined
  return onMessage(messaging, (payload) => {
    console.info('FCM foreground notification', payload)
  })
}
