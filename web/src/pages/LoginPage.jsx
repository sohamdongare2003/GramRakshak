import { useEffect, useRef, useState } from 'react'
import { PhoneCall } from 'lucide-react'
import { GoogleAuthProvider, onAuthStateChanged, RecaptchaVerifier, signInWithPhoneNumber, signInWithPopup, signOut } from 'firebase/auth'
import { collection, doc, getDoc, getDocs, query, runTransaction, serverTimestamp, where } from 'firebase/firestore'
import { toast } from 'sonner'
import { useNavigate } from 'react-router-dom'
import { auth } from '../config/firebase'
import { db } from '../config/firebaseFirestore'

function normalizePhoneNumber(value) {
  const compact = value.trim().replace(/[\s()-]/g, '')
  if (/^\d{10}$/.test(compact)) return `+91${compact}`
  if (/^\+?[1-9]\d{7,14}$/.test(compact)) {
    return compact.startsWith('+') ? compact : `+${compact}`
  }
  return null
}

function getEnrollmentErrorMessage(error) {
  const code = typeof error?.code === 'string' ? error.code : ''
  const message = typeof error?.message === 'string' ? error.message.trim() : ''
  if (code === 'functions/internal' || /^internal(?:\s*\[\d+\])?$/i.test(message)) {
    return 'Account creation failed because of a server error. Please try again. If it continues, contact the administrator.'
  }
  return message || 'Could not create your citizen account. Please try again.'
}

function normalizeVillageName(value) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en')
}

async function getVillageDocumentId(normalizedName) {
  const bytes = new TextEncoder().encode(normalizedName)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `v-${hash}`
}

function LoginPage() {
  const navigate = useNavigate()
  const recaptchaVerifier = useRef(null)
  const [user, setUser] = useState(null)
  const [authReady, setAuthReady] = useState(false)
  const [authMode, setAuthMode] = useState('login')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [confirmation, setConfirmation] = useState(null)
  const [signup, setSignup] = useState({ name: '', villageName: '' })
  const [isAccountReady, setIsAccountReady] = useState(false)
  const [isCheckingAccount, setIsCheckingAccount] = useState(false)
  const [accountSetupError, setAccountSetupError] = useState('')
  const [accountCheckAttempt, setAccountCheckAttempt] = useState(0)
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => onAuthStateChanged(
    auth,
    (currentUser) => {
      setUser(currentUser)
      setAuthReady(true)
    },
    (error) => {
      setAuthReady(true)
      toast.error(error.message)
    },
  ), [])

  useEffect(() => {
    let active = true
    if (!authReady || !user) return undefined

    const prepareAccount = async () => {
      setIsCheckingAccount(true)
      setAccountSetupError('')
      try {
        const profileSnapshot = await getDoc(doc(db, 'users', user.uid))
        const profile = profileSnapshot.data()
        if (profileSnapshot.exists()) {
          if (authMode === 'register') {
            await signOut(auth)
            if (active) {
              const message = 'This account is already registered. Please log in instead.'
              setAuthMode('login')
              setAccountSetupError(message)
              toast.error(message)
            }
            return
          }
          if (profile?.isBlocked !== false) {
            throw new Error('This account is blocked or inactive. Contact your village administrator.')
          }
          if (profile.role === 'ADMIN') {
            navigate('/admin', { replace: true })
            return
          }
          if (profile.role === 'OFFICIAL') {
            navigate('/dashboard', { replace: true })
            return
          }
          if (profile.role === 'CITIZEN' && typeof profile.villageId === 'string') {
            navigate('/citizen', { replace: true })
            return
          }
          throw new Error('This account profile is incomplete. Contact your village administrator.')
        }
        if (authMode === 'login') {
          setAccountSetupError('No citizen profile was found for this account. Choose Register to create one.')
          setIsAccountReady(false)
          await signOut(auth)
          return
        }
        if (user.providerData.some((provider) => provider.providerId === 'google.com')
          && user.emailVerified !== true) {
          throw new Error('Verify your Google account email before continuing.')
        }
        if (!user.phoneNumber && !user.email) {
          throw new Error('Sign in with a verified phone number or Google account to register.')
        }
        if (!active) return
        setSignup((current) => ({
          name: current.name || user.displayName || '',
          villageName: current.villageName,
        }))
        setIsAccountReady(true)
      } catch (error) {
        if (active) {
          setAccountSetupError(error instanceof Error ? error.message : 'Could not load account setup.')
          setIsAccountReady(true)
        }
      } finally {
        if (active) setIsCheckingAccount(false)
      }
    }

    prepareAccount()
    return () => {
      active = false
    }
  }, [accountCheckAttempt, authMode, authReady, navigate, user])

  useEffect(() => () => recaptchaVerifier.current?.clear(), [])

  const sendCode = async (event) => {
    event.preventDefault()
    const normalizedPhone = normalizePhoneNumber(phone)
    if (!normalizedPhone) {
      toast.error('Enter a valid international number, or a 10-digit Indian mobile number.')
      return
    }

    setIsSubmitting(true)
    try {
      const verifier = recaptchaVerifier.current ?? new RecaptchaVerifier(auth, 'recaptcha-container', { size: 'normal' })
      recaptchaVerifier.current = verifier
      const result = await signInWithPhoneNumber(auth, normalizedPhone, verifier)
      setPhone(normalizedPhone)
      setConfirmation(result)
      toast.success('Verification code sent.')
    } catch (error) {
      recaptchaVerifier.current?.clear()
      recaptchaVerifier.current = null
      toast.error(error instanceof Error ? error.message : 'Could not send the verification code.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const signInWithGoogle = async () => {
    setIsSubmitting(true)
    try {
      const provider = new GoogleAuthProvider()
      provider.setCustomParameters({ prompt: 'select_account' })
      await signInWithPopup(auth, provider)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not sign in with Google.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const verifyCode = async (event) => {
    event.preventDefault()
    if (!/^\d{6}$/.test(code)) {
      toast.error('Enter the six-digit verification code.')
      return
    }

    setIsSubmitting(true)
    try {
      await confirmation.confirm(code)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not verify the code.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const completeSignup = async (event) => {
    event.preventDefault()
    if (!user || isSubmitting) return

    const name = signup.name.trim()
    if (!name || name.length > 100) {
      toast.error('Enter your name using 1 to 100 characters.')
      return
    }
    const villageName = signup.villageName.trim().replace(/\s+/g, ' ')
    const normalizedVillageName = normalizeVillageName(villageName)
    if (villageName.length < 2 || villageName.length > 120 || villageName.includes('/')) {
      toast.error('Enter a village name using 2 to 120 characters without a slash.')
      return
    }

    setIsSubmitting(true)
    setAccountSetupError('')
    try {
      const userRef = doc(db, 'users', user.uid)
      const villageCollection = collection(db, 'villages')
      const normalizedQuery = query(villageCollection, where('normalizedName', '==', normalizedVillageName))
      const legacyQuery = query(villageCollection, where('name', '==', villageName))
      const villageDocumentId = await getVillageDocumentId(normalizedVillageName)
      const deterministicVillageRef = doc(db, 'villages', villageDocumentId)
      const [normalizedVillages, legacyVillages] = await Promise.all([
        getDocs(normalizedQuery),
        getDocs(legacyQuery),
      ])
      const villageCandidates = new Map([
        ...normalizedVillages.docs.map((snapshot) => [snapshot.ref.path, snapshot.ref]),
        ...legacyVillages.docs.map((snapshot) => [snapshot.ref.path, snapshot.ref]),
      ])

      await runTransaction(db, async (transaction) => {
        const [profileSnapshot, deterministicVillage, ...candidateVillages] = await Promise.all([
          transaction.get(userRef),
          transaction.get(deterministicVillageRef),
          ...Array.from(villageCandidates.values(), (villageRef) => transaction.get(villageRef)),
        ])
        if (profileSnapshot.exists()) {
          throw new Error('This account already has a profile. Sign in again to continue.')
        }

        const existingVillage = candidateVillages.find((snapshot) =>
          snapshot.exists() && snapshot.data().normalizedName === normalizedVillageName,
        )
          ?? candidateVillages.find((snapshot) => snapshot.exists() && snapshot.data().name === villageName)
          ?? (deterministicVillage.exists() ? deterministicVillage : null)
        if (existingVillage?.data().isActive === false) {
          throw new Error('This village is not accepting new accounts. Contact an administrator.')
        }

        const villageRef = existingVillage?.ref ?? deterministicVillageRef
        const villageId = villageRef.id
        if (!existingVillage) {
          transaction.set(villageRef, {
            villageId,
            name: villageName,
            normalizedName: normalizedVillageName,
            isActive: true,
            escalationMinutes: 5,
            createdBy: user.uid,
            createdAt: serverTimestamp(),
          })
        }

        transaction.set(userRef, {
          name,
          phone: user.phoneNumber,
          email: user.email,
          role: 'CITIZEN',
          villageId,
          wardId: null,
          isBlocked: false,
          fakeAlertCount: 0,
          language: 'en',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      })

      toast.success('Citizen account created.')
      navigate('/citizen', { replace: true })
    } catch (error) {
      console.error('Citizen enrollment failed:', error)
      const message = getEnrollmentErrorMessage(error)
      setAccountSetupError(message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const changeAccount = async () => {
    try {
      await signOut(auth)
      setConfirmation(null)
      setCode('')
      setPhone('')
      setIsAccountReady(false)
      setAccountSetupError('')
      setSignup({ name: '', villageName: '' })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not switch accounts.')
    }
  }

  const retryAccountSetup = () => {
    setIsAccountReady(false)
    setAccountCheckAttempt((attempt) => attempt + 1)
  }

  return (
    <div className="login-shell">
      <div className="auth-card glass-card">
        <span className="eyebrow">Secure access</span>
        <h1>{user ? 'Create your citizen account' : authMode === 'register' ? 'Register as a citizen' : 'Log in to GramRakshak'}</h1>
        <p className="muted-copy">
          {user
            ? 'Your account is verified. Complete your citizen profile to continue.'
            : authMode === 'register'
              ? 'Create your citizen account with Google or a verified phone number.'
              : 'Log in with the Google account or phone number linked to your citizen account.'}
        </p>
        {!user && !confirmation && authReady && (
          <div className="auth-mode-tabs" role="tablist" aria-label="Account access">
            <button
              type="button"
              role="tab"
              aria-selected={authMode === 'login'}
              className={authMode === 'login' ? 'auth-mode-tab active' : 'auth-mode-tab'}
              onClick={() => {
                setAuthMode('login')
                setAccountSetupError('')
              }}
            >
              Log in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={authMode === 'register'}
              className={authMode === 'register' ? 'auth-mode-tab active' : 'auth-mode-tab'}
              onClick={() => {
                setAuthMode('register')
                setAccountSetupError('')
              }}
            >
              Register
            </button>
          </div>
        )}
        {!authReady || (user && isCheckingAccount) ? (
          <p className="muted-copy" role="status">Checking your account…</p>
        ) : user && isAccountReady ? (
          <>
            <form onSubmit={completeSignup}>
              <p className="muted-copy">
                Signed in with {user.email ? `Google: ${user.email}` : `phone: ${user.phoneNumber || 'verified'}`}
              </p>
              <label className="form-label" htmlFor="signup-name">Your name</label>
              <input
                className="form-input"
                id="signup-name"
                type="text"
                autoComplete="name"
                maxLength={100}
                value={signup.name}
                onChange={(event) => setSignup((current) => ({ ...current, name: event.target.value }))}
                required
              />
              <label className="form-label" htmlFor="signup-village">Your village</label>
              <input
                className="form-input"
                id="signup-village"
                type="text"
                autoComplete="address-level2"
                maxLength={120}
                placeholder="Enter your village name"
                value={signup.villageName}
                onChange={(event) => setSignup((current) => ({ ...current, villageName: event.target.value }))}
                required
              />
              <p className="muted-copy">If your village is new, it will be added when you create your account.</p>
              {accountSetupError && <p className="form-error" role="alert">{accountSetupError}</p>}
              <button type="submit" className="primary-button wide" disabled={isSubmitting}>
                {isSubmitting ? 'Creating account…' : 'Create citizen account'}
              </button>
            </form>
            <button type="button" className="secondary-button wide change-phone" onClick={changeAccount}>
              Use a different account
            </button>
            {accountSetupError && (
              <button type="button" className="secondary-button wide change-phone" onClick={retryAccountSetup}>
                Retry account setup
              </button>
            )}
          </>
        ) : user && accountSetupError ? (
          <>
            <p className="form-error" role="alert">{accountSetupError}</p>
            <button type="button" className="secondary-button wide" onClick={retryAccountSetup}>
              Retry account setup
            </button>
            <button type="button" className="secondary-button wide change-phone" onClick={changeAccount}>
              Use a different account
            </button>
          </>
        ) : !confirmation ? (
          <>
            {accountSetupError && <p className="form-error" role="alert">{accountSetupError}</p>}
            <button type="button" className="secondary-button wide google-button" onClick={signInWithGoogle} disabled={isSubmitting}>
              <span className="google-mark" aria-hidden="true">G</span>
              {isSubmitting
                ? 'Opening Google…'
                : authMode === 'register'
                  ? 'Register with Google'
                  : 'Log in with Google'}
            </button>
            <div className="auth-divider"><span>or use your phone</span></div>
            <form onSubmit={sendCode}>
              <label className="form-label" htmlFor="phone-number">Phone number</label>
              <input
                className="form-input"
                id="phone-number"
                type="tel"
                autoComplete="tel"
                inputMode="tel"
                placeholder="9876543210 or +14155552671"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
                required
              />
              <p className="muted-copy">Enter a 10-digit Indian mobile number or an international number with country code.</p>
              <div className="recaptcha-slot" id="recaptcha-container" />
              <button type="submit" className="primary-button wide" disabled={isSubmitting}>
                {isSubmitting
                  ? 'Sending code…'
                  : authMode === 'register'
                    ? 'Register with phone'
                    : 'Log in with phone'}
              </button>
            </form>
          </>
        ) : (
          <form onSubmit={verifyCode}>
            <p className="muted-copy">Enter the code sent to {phone.trim()}.</p>
            <label className="form-label" htmlFor="verification-code">Verification code</label>
            <input
              className="form-input otp-input"
              id="verification-code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              pattern="[0-9]{6}"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
              required
            />
            <button type="submit" className="primary-button wide" disabled={isSubmitting}>
              {isSubmitting ? 'Verifying…' : 'Verify and continue'}
            </button>
            <button type="button" className="secondary-button wide change-phone" onClick={changeAccount}>
              Use Google instead
            </button>
          </form>
        )}
        {!user && (
          <>
            <div className="auth-meta">
              <PhoneCall size={16} />
              <span>Phone verification is protected by reCAPTCHA.</span>
            </div>
            <p className="muted-copy login-notice">
              {authMode === 'register'
                ? 'New accounts are enrolled as citizens. Staff access is assigned by an administrator.'
                : 'Use the phone or Google account you registered with. Staff access is assigned by an administrator.'}
            </p>
          </>
        )}
      </div>
    </div>
  )
}

export default LoginPage
