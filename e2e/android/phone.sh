#!/usr/bin/env bash
# Prepares the virtual phone, installs the app and runs phone.mjs.
set -euo pipefail
# The phone's own pop-ups would cover the app.
adb shell settings put global hide_error_dialogs 1
adb shell settings put secure immersive_mode_confirmations confirmed
# Three buttons at the bottom, as on many phones here; and the on-screen keyboard.
adb shell cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.threebutton
adb shell settings put secure show_ime_with_hard_keyboard 1
sleep 20
adb reverse tcp:54321 tcp:54321   # the throwaway database
adb reverse tcp:8099 tcp:8099     # the pretend outside page
adb install -r android/app/build/outputs/apk/release/app-release.apk
adb shell pm grant com.mediward.app android.permission.CAMERA
adb push fake-xray.jpg /sdcard/Pictures/fake-xray.jpg
# Waits until the picture is in the phone's gallery.
adb shell content call --uri content://media --method scan_file --arg /storage/emulated/0/Pictures/fake-xray.jpg
adb shell content query --uri content://media/external/images/media --projection _display_name | grep fake-xray.jpg
timeout 1200 node e2e/android/phone.mjs
