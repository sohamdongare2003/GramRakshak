import { getFunctions, connectFunctionsEmulator } from 'firebase/functions'
import { app } from './firebase'

export const functions = getFunctions(app, 'asia-south1')

if (import.meta.env.DEV) {
  connectFunctionsEmulator(functions, '127.0.0.1', 5001)
}
