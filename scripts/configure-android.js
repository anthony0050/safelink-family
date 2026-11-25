const fs = require('fs');
const path = require('path');

const manifestPath = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found at:', manifestPath);
  process.exit(1);
}

let manifest = fs.readFileSync(manifestPath, 'utf8');

const permissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_BACKGROUND_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.WAKE_LOCK',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE'
];

let additions = '';
for (const perm of permissions) {
  if (!manifest.includes(perm)) {
    additions += `    <uses-permission android:name="${perm}" />\n`;
  }
}

if (!manifest.includes('android.hardware.location.gps')) {
  additions += `    <uses-feature android:name="android.hardware.location.gps" android:required="false" />\n`;
}

if (additions) {
  manifest = manifest.replace('<application', `${additions}\n    <application`);
  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('Successfully injected background GPS & notification permissions into AndroidManifest.xml');
} else {
  console.log('All required permissions already present.');
}
