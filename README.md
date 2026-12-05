# OnCamino app

The OnCamino phone app: the live Camino Francés map from oncamino.app in app mode, with native GPS so tracking keeps going while the phone is locked.

- Opens `https://oncamino.app/?app=1` (the site's app layout).
- The site loads `native.js` (OnCamino Map plugin, oncamino-app part) only inside this app; it routes the map's location requests to the phone's background GPS.
- `www/index.html` is shown only if the very first launch has no connection.
- Route data for the app: `https://oncamino.app/wp-json/oncamino/v1/route`.

Builds: every push to `main` builds the Android test version (GitHub Actions) and publishes it under Releases → "OnCamino test version (Android)". The iPhone build (`.github/workflows/ios.yml`) runs on GitHub's Mac machines, signs the app with the App Store Connect API key and uploads it to TestFlight. It needs four repository secrets: `APPSTORE_KEY_ID`, `APPSTORE_ISSUER_ID`, `APPSTORE_P8` and `APPLE_TEAM_ID`.
