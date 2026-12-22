const { withMainApplication } = require('expo/config-plugins');

// React Native 0.86 creates some Android views ahead of their commit, from a queue that only drains on a drawn frame.
// In the background no frame is drawn: a view that is committed and then flattened away is still marked as created when
// the queue drains on return. The next time it is needed its Create is skipped, mounting throws "Unable to find viewState
// for tag", and React Native stops: a blank screen until the app is killed. A captain with a job hits this coming back
// from the home screen. Turning the early creation off removes the stale mark; every view is created by its own commit.
// Drop this plugin when React Native clears the queue itself (check FabricMountingManager.cpp after an upgrade).
const FLAGS = 'com.facebook.react.internal.featureflags';
const LOAD = /^([ \t]*)loadReactNative\(this\)[ \t]*(\r?\n)/m;

function addStableViewMounting(source) {
  if (source.includes('disableViewPreallocationAndroid')) return source;
  if (!LOAD.test(source)) throw new Error('with-stable-view-mounting could not find loadReactNative(this) in MainApplication.');
  // load() already set the stable flags, which are these defaults; they are applied again with the one change, before any
  // surface starts. The stable class itself is final.
  return source.replace(LOAD, (line, pad, eol) => line + [
    `${FLAGS}.ReactNativeFeatureFlags.dangerouslyForceOverride(`,
    `  object : ${FLAGS}.ReactNativeNewArchitectureFeatureFlagsDefaults() {`,
    '    override fun disableViewPreallocationAndroid(): Boolean = true',
    '  })',
  ].map(text => pad + text + eol).join(''));
}

module.exports = config => withMainApplication(config, mod => {
  if (mod.modResults.language !== 'kt') throw new Error('with-stable-view-mounting expects the Kotlin application template.');
  mod.modResults.contents = addStableViewMounting(mod.modResults.contents);
  return mod;
});
module.exports.addStableViewMounting = addStableViewMounting;
