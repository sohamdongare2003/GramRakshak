<<<<<<< HEAD
# GramRakshak

GramRakshak is a React/Vite civic safety app backed by Firebase Authentication, Firestore, Storage, and Cloud Functions.

## Local development

1. Copy `web/.env.example` to `web/.env.local` and fill in the Firebase Web App configuration values.
2. Install dependencies if needed:

   ```powershell
   npm install
   npm --prefix web install
   npm --prefix functions install
   ```

3. Start the Firebase emulators in one terminal (this builds the Cloud Functions first):

   ```powershell
   npm run emulators
   ```

4. In another terminal, seed the village and demo users/reports:

   ```powershell
   npm run seed:demo
   ```

   Demo phone accounts: `+16505550101` (administrator), `+16505550102` (official), and `+16505550103` (citizen). The Auth emulator prints a verification code when a phone account signs in.

5. Start the web app:

   ```powershell
   npm run web:dev
   ```

In development, the web app uses the `demo-project` emulator project and connects to Auth, Firestore, and Storage on ports 9099, 8080, and 9199. Configure a test phone number in the Auth emulator and retrieve its verification code from the emulator output.

## Sign-in, enrollment, and reports

The authentication screen has separate **Log in** and **Register** options, each supporting Firebase Phone Authentication (with reCAPTCHA) and Google sign-in. Login requires an existing citizen profile; registration verifies with a provider, asks for the user's name and village, and creates a citizen profile directly in Firestore. A Firestore transaction reuses a normalized village record or creates one with a deterministic ID. Firestore Security Rules—not client-supplied role claims—protect profile roles, village membership, reports, staff actions, history, and notifications. Staff roles cannot be self-assigned. Enable Google sign-in and add the deployed site domain to Authentication's authorized domains. Phone SMS may require a billing-enabled Firebase plan; use Google sign-in when staying on Spark.

The citizen portal listens to the signed-in user's ten most recent reports and supports complaint submission with a category, description, landmark, optional GPS coordinates, and one optional JPEG, PNG, or WebP photo under 5 MB. On supported phones, the photo picker can open the rear camera. Photos are uploaded to the report's protected Storage path and shown to the report owner and village staff. Confirmed SOS submissions appear in the home page's live alert card; only the category, status, and submission time are public. Descriptions, names, addresses, photos, and precise locations stay in the protected report record. The alert is removed from the live feed when staff resolve or reject the emergency.

The citizen portal's **Track my location** and **Use my location** actions request a one-time high-accuracy position from the browser's Geolocation API. The map shows the device-reported position and accuracy radius; it does not continuously track the device. Users must grant browser permission and enable location services. Geolocation requires HTTPS in production (localhost is allowed for development), and map tiles require an internet connection.

The staff dashboard provides a village-scoped live queue, assignment to self, guarded status transitions, and notifications written atomically with the report update. The global administrator dashboard can assign any active report to the administrator, acknowledge it, move it to in progress, resolve it, or reject it across villages. Each admin action writes report history and relevant in-app notifications in the same Firestore batch; security rules permit these cross-village writes only for an active `ADMIN` profile. Administrators can promote an already registered citizen to village official within their village. Staff receive new reports through the live queue; push notifications, server-side triggers, and trusted server-generated audit logs are not available on the Spark plan.

The **Official government news** section on `/admin` and the public homepage show the same automatically synchronized Press Information Bureau of India (PIB) RSS feed. A scheduled Cloud Function checks it every 15 minutes, retains the latest 100 items, and the homepage displays the latest three. News includes a link to the original PIB article; Firestore rules allow public reads but deny client writes. This is an official national feed, not a live feed of every story on the internet or a dedicated emergency-alert service.

Production builds require all `VITE_FIREBASE_*` values from `web/.env.example`.

## Firebase Spark setup (no Cloud Functions)

The web app's core Auth/Firestore flows do not require deployed Cloud Functions. To use the Spark (no-cost) plan:

1. Enable Google as an Authentication provider and add `localhost` plus your deployed domain to Authorized domains. Phone SMS may not be available without billing.
2. Set `web/.env.local` with this Firebase project's Web App config, then build the web app with `npm run web:build`.
3. Select and verify the project with `npx firebase use --add`.
4. Create/enable the project's Firebase Storage bucket, then deploy Firestore rules, Storage rules, indexes, and Hosting (do not deploy Functions):

   ```powershell
   npx firebase deploy --project YOUR_PROJECT_ID --only firestore:rules,firestore:indexes,storage,hosting
   ```

   Firebase may require the project to use the Blaze plan to create or use a Storage bucket. If the Firebase Console requires billing, image uploads cannot work until Storage is enabled for the project.

5. Sign in with Google, create the first citizen account, and let it create/select the village.
6. To bootstrap the first administrator, enable the Email/Password sign-in provider in Firebase Authentication and create the administrator's email/password account in Authentication. Copy that account's UID, then create `users/{uid}` in Firestore with the administrator profile fields and `role: "ADMIN"`, `isBlocked: false`, and a valid `villageId`. Set the role only through the trusted Firebase Console; client rules do not allow self-promotion. Deploy the Firestore rules after granting the role. The administrator can then sign in at `/admin` with that email and password to review, assign, and manage reports across all villages. Do not put credentials in source code or `.env` files. Village staff continue to use `/dashboard`.

The scheduled news function requires the Firebase Blaze plan (Cloud Scheduler and deployed Cloud Functions). To deploy the rules and automatic feed after enabling billing and selecting your project, run:

```powershell
npx firebase deploy --project YOUR_PROJECT_ID --only firestore:rules,functions:syncOfficialNews
```

The first news items appear after the scheduled function runs, which can take up to 15 minutes. Local emulator development still works with `npm run emulators`.

Before any real deployment, test rules and role setup in a separate Firebase project. Review privacy, retention, incident response, and operational monitoring. The SOS flow creates an in-app critical report; it does not dispatch emergency services.

FCM push delivery, offline synchronization, automated SLA escalation, and production end-to-end testing remain outstanding.
=======
# GramRakshak
>>>>>>> 15d5a78f925765d6aa4523b4439d29ecf4e3b4c4
