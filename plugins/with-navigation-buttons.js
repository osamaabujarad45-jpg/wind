const { withMainActivity } = require('expo/config-plugins');

// Edge-to-edge chooses the three-button bar's contrast at launch. When Wind changes
// appearance in place, AppCompat updates the activity theme but leaves that choice behind.
const create = /^([ \t]*)super\.onCreate\(null\)[ \t]*;?[ \t]*\r?\n[ \t]*\}/m;
function addNavigationButtons(source) {
  if (source.includes('private fun syncWindNavigationButtons()')) return source;
  if (!create.test(source) || source.includes('override fun onNightModeChanged(')) {
    throw new Error('with-navigation-buttons expects the Expo Kotlin MainActivity and no existing night mode override.');
  }
  return source.replace(create, (_, pad) => `${pad}super.onCreate(null)
    syncWindNavigationButtons()
  }

  override fun onNightModeChanged(mode: Int) {
    super.onNightModeChanged(mode)
    syncWindNavigationButtons()
  }

  private fun syncWindNavigationButtons() {
    val night = resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK
    val dark = night == android.content.res.Configuration.UI_MODE_NIGHT_YES
    val preO = android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.O
    val darkBar = dark || preO
    window.navigationBarColor = android.graphics.Color.parseColor(if (darkBar) "#0A1022" else "#F3F5FA")
    if (android.os.Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
    if (!preO) {
      androidx.core.view.WindowCompat.getInsetsController(window, window.decorView)
        .isAppearanceLightNavigationBars = !dark
    }
  }`);
}

module.exports = config => withMainActivity(config, mod => {
  if (mod.modResults.language !== 'kt') throw new Error('with-navigation-buttons expects Kotlin.');
  mod.modResults.contents = addNavigationButtons(mod.modResults.contents);
  return mod;
});
module.exports.addNavigationButtons = addNavigationButtons;
