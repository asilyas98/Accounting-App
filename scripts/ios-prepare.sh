#!/bin/bash
# Fixes for building a CI-generated Capacitor iOS project with recent Xcode versions.
set -e
PODFILE=ios/App/Podfile
PBX=ios/App/App.xcodeproj/project.pbxproj

if ! grep -q "BT_FIX" "$PODFILE"; then
  FIX='  # BT_FIX: allow CocoaPods scripts to copy frameworks; resource bundles need no signing
  installer.pods_project.targets.each do |t|
    t.build_configurations.each do |c|
      c.build_settings["ENABLE_USER_SCRIPT_SANDBOXING"] = "NO"
      if t.respond_to?(:product_type) && t.product_type == "com.apple.product-type.bundle"
        c.build_settings["CODE_SIGNING_ALLOWED"] = "NO"
      end
    end
  end'
  if grep -q "post_install do |installer|" "$PODFILE"; then
    FIX="$FIX" perl -0pi -e 's/post_install do \|installer\|\n/"post_install do |installer|\n$ENV{FIX}\n"/e' "$PODFILE"
  else
    printf '\npost_install do |installer|\n%s\nend\n' "$FIX" >> "$PODFILE"
  fi
fi

# App target: turn off user-script sandboxing (blocks "[CP] Embed Pods Frameworks" during archive)
sed -i '' 's/ENABLE_USER_SCRIPT_SANDBOXING = YES;/ENABLE_USER_SCRIPT_SANDBOXING = NO;/g' "$PBX"
grep -q "ENABLE_USER_SCRIPT_SANDBOXING" "$PBX" || \
  perl -pi -e 's/(IPHONEOS_DEPLOYMENT_TARGET = [0-9.]+;)/$1\n\t\t\t\tENABLE_USER_SCRIPT_SANDBOXING = NO;/' "$PBX"

echo "--- Podfile post_install ---"; sed -n '/post_install/,/^end/p' "$PODFILE"
