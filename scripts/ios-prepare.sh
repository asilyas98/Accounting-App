#!/bin/bash
# Fixes for building a CI-generated Capacitor iOS project with recent Xcode versions.
set -e
MIN_IOS="15.0"   # Xcode 27 supports iOS 15.0 and newer
PODFILE=ios/App/Podfile
PBX=ios/App/App.xcodeproj/project.pbxproj

# 1. Minimum iOS version for the app and every CocoaPods target
perl -pi -e "s/^platform :ios, .*/platform :ios, '$MIN_IOS'/" "$PODFILE"
perl -pi -e "s/IPHONEOS_DEPLOYMENT_TARGET = (1[0-4](\.\d+)?|[0-9](\.\d+)?);/IPHONEOS_DEPLOYMENT_TARGET = $MIN_IOS;/g" "$PBX"

# 2. post_install: deployment target, no script sandboxing, no signing for resource bundles
if ! grep -q "BT_FIX_V2" "$PODFILE"; then
  FIX="  # BT_FIX_V2
  installer.pods_project.targets.each do |t|
    t.build_configurations.each do |c|
      c.build_settings[\"IPHONEOS_DEPLOYMENT_TARGET\"] = \"$MIN_IOS\"
      c.build_settings[\"ENABLE_USER_SCRIPT_SANDBOXING\"] = \"NO\"
      if t.respond_to?(:product_type) && t.product_type == \"com.apple.product-type.bundle\"
        c.build_settings[\"CODE_SIGNING_ALLOWED\"] = \"NO\"
      end
    end
  end"
  if grep -q "post_install do |installer|" "$PODFILE"; then
    FIX="$FIX" perl -0pi -e 's/post_install do \|installer\|\n/"post_install do |installer|\n$ENV{FIX}\n"/e' "$PODFILE"
  else
    printf '\npost_install do |installer|\n%s\nend\n' "$FIX" >> "$PODFILE"
  fi
fi

# 3. App target: no user-script sandboxing (blocks "[CP] Embed Pods Frameworks" during archive)
perl -pi -e 's/ENABLE_USER_SCRIPT_SANDBOXING = YES;/ENABLE_USER_SCRIPT_SANDBOXING = NO;/g' "$PBX"
grep -q "ENABLE_USER_SCRIPT_SANDBOXING" "$PBX" || \
  perl -pi -e 's/(IPHONEOS_DEPLOYMENT_TARGET = [0-9.]+;)/$1\n\t\t\t\tENABLE_USER_SCRIPT_SANDBOXING = NO;/' "$PBX"

echo "--- Podfile ---"; grep -n "platform :ios" "$PODFILE"; sed -n '/post_install/,/^end/p' "$PODFILE"
echo "--- App deployment targets ---"; grep -n "IPHONEOS_DEPLOYMENT_TARGET" "$PBX" | sort -u
