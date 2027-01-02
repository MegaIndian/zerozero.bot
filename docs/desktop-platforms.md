# Stream Workspaces on desktop

Start the desktop app with its built-in server. In a profile with Stream Workspaces enabled, choose **Get Ready to Stream**. Add trusted apps with the file picker. Leave one window open per app, arrange them, then choose **Capture layout**. **Restore only** leaves closed apps alone. **Launch only** skips window control.

- **Windows** accepts local .exe files. Only Windows offers **Close started apps**. It checks the original running process and asks before requesting a close. OBS and Chat stay open.
- **macOS** accepts .app bundles. Launching uses the system app opener. Capturing, moving and minimizing use System Events and may require Automation and Accessibility access. Use Launch only if you prefer to leave those permissions off. Capture normal windows outside full screen. Zoomed windows are saved as rectangles.
- **Linux** accepts executable ELF files and AppImages. Pick the actual binary. Desktop shortcuts and scripts are excluded. On X11, window control uses wmctrl, xrandr, xprop and xdotool in /usr/bin. The window manager can adjust the requested size and position. Programs that hand off to a different executable, including some AppImages, may not be recognized when already running.
- **Wayland** controls window placement. Workspaces can launch apps and resize Chat. Global shortcuts, overlay stacking and click-through depend on the compositor. Use the app menu to turn the overlay off if the shortcut is unavailable.

## Startup and updates

Use **Start when the computer starts** in the installed app. On Linux, keep the AppImage at a fixed path. The app creates a per-user XDG autostart entry. If you plan to move the file, turn startup off first and turn it back on from the new location. On a desktop without a tray, open the app again to show its window.

Windows and AppImage builds use the updater. Mac downloads open the matching disk image. Other Linux builds offer a matching AppImage when one is published.

## Native checks

Run the fixture suite with npm test. For a separate read-only host check, set ZZB_NATIVE_TESTS to 1 and run node --test test/desktop-native.test.ts. That check never starts another app or moves a window.

For a manual check, use a test profile and an empty document. Confirm that Restore only leaves a closed app closed, Get Ready launches it once, and a second run reuses it. Capture and restore on two screens, disconnect one, then repeat. Check denied permissions, two matching windows and an unavailable hotkey. Test login and update behavior separately in a packaged build.
