# Firebase setup — IV Safety & Security (editable version)

This turns the static snapshot into a **shared, editable** bulletin: everyone
with an account signs in and sees/edits the same bulletins, JK Lists and news.
It takes about 10–15 minutes, costs nothing on Firebase's free "Spark" plan,
and needs no coding — just clicking and one copy-paste.

You only do this **once**. After that, the page in this repository just works.

---

## Step 1 — Create the Firebase project

1. Go to <https://console.firebase.google.com> and sign in with a Google account.
2. Click **Add project** (or "Create a project").
3. Name it something like `iv-safety-security` and click through the prompts.
   (Google Analytics is optional — you can turn it off.)
4. Wait for the project to be created, then click **Continue**.

## Step 2 — Turn on the database (Firestore)

1. In the left menu, open **Build → Firestore Database**.
2. Click **Create database**.
3. Choose a location (the default is fine) and start in **production mode**.
4. Click **Create**.

## Step 3 — Paste in the security rules (who can see the data)

Still on the Firestore page:

1. Click the **Rules** tab.
2. Delete what's there and paste this exactly:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null;
    }
  }
}
```

3. Click **Publish**.

This means: **nobody can read or write anything unless they are signed in.**
There is no public access.

## Step 4 — Turn on sign-in methods (Authentication)

1. In the left menu, open **Build → Authentication**.
2. Click **Get started**.
3. On the **Sign-in method** tab, enable **Email/Password**.
4. Also enable **Google** if you want the "Sign in with Google" button to work
   (pick a support email when asked).

> Tip: after your team has created their accounts, you can turn **off** new
> sign-ups by disabling "Email/Password sign-up" isn't a separate switch in
> Firebase — instead, delete any account you don't recognize under the
> **Users** tab, and only share the page link with people you trust.

## Step 5 — Register the web app and copy its config

1. Go back to the project home (click the Firebase logo, top left).
2. Click the **web** icon — it looks like `</>` — to add a web app.
3. Give it a nickname like `bulletin` and click **Register app**.
   (You do **not** need Firebase Hosting — GitHub Pages hosts the page.)
4. Firebase shows you a block of code with a `firebaseConfig` object in it.
   Copy the six values (`apiKey`, `authDomain`, `projectId`, `storageBucket`,
   `messagingSenderId`, `appId`).

## Step 6 — Paste the config into this repository

1. In this GitHub repository, open the file **`config.js`**.
2. Click the pencil (edit) icon.
3. Replace each `YOUR_...` placeholder with the value you copied in Step 5.
   Keep the quotation marks and commas exactly as they are.
4. Click **Commit changes**.

That's the only file you ever need to edit by hand.

## Step 7 — Turn on GitHub Pages (if it isn't already)

1. In this repository, go to **Settings → Pages**.
2. Under "Build and deployment", choose **Deploy from a branch**,
   branch **`main`**, folder **`/ (root)`**, and click **Save**.
3. After a minute, GitHub shows your site address, like
   `https://YOUR-NAME.github.io/IV-S-S/`. That's the shareable link.

## Step 8 — First sign-in and loading the starting data

1. Open the site link. You'll get a sign-in screen.
2. Click **Create account** with your email and a password (first person only;
   everyone else does the same, or use Google).
3. The **Southwest** region starts empty. Click the orange
   **"Load starting data"** button — it fills in the October 2026 bulletin
   (61 reports), the JK List, news sources and the news items already in that
   bulletin, exactly as in the December 5, 2026 snapshot.
4. Do the same for Central, Northeast, Southeast and Florida to load their
   JK Lists (Midwest and West load their news sources; their JK Lists are
   still to be added).

From then on, everything saves automatically to the shared database:
bulletins (use **Save bulletin** in the Editor), JK centers, news items and
dismissals are the same for every signed-in user, on any device.

---

## Files in this repository

| File | What it is |
|---|---|
| `index.html` | The editable app (this is the page GitHub Pages serves). |
| `config.js` | Your Firebase config — the one file you paste into (Step 6). |
| `snapshot.html` | The original view-only snapshot from December 5, 2026. Kept for reference; it does not change. |
| `FIREBASE_SETUP.md` | This guide. |
| `README.md` | Project overview. |

## Troubleshooting

- **"Firebase not configured yet" screen** — Step 6 wasn't finished, or a
  value still says `YOUR_...`. Re-check `config.js`.
- **Sign-in works but data never loads / permission errors** — the Step 3
  rules weren't published, or you're signed in with an account while the
  rules were replaced. Re-paste the rules and click **Publish**.
- **"Sign in with Google" fails** — Google sign-in isn't enabled
  (Step 4), or your GitHub Pages address isn't in Firebase's authorized
  domains: Firebase console → Authentication → Settings → Authorized
  domains → add `YOUR-NAME.github.io`.
- **News Refresh says a feed "could not be read"** — some agencies (notably
  fbi.gov) block other websites from reading their feeds directly
  (a browser rule called CORS). The app reports exactly which feeds failed
  and never makes items up; add those items by hand with the
  "Add a news item by hand" form. Weather alerts come from
  api.weather.gov, which does allow browser access.
