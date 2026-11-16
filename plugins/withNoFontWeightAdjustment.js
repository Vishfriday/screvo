/**
 * Stops Android's "Bold font" setting from clipping Screvo's text.
 *
 * From Android 12 a phone can ask every app to draw its text heavier
 * (Configuration.fontWeightAdjustment). React Native measures a label at the
 * weight the style asks for, but the TextView then draws it at the heavier,
 * wider weight, so the last letter or two fall outside the box: "0:29" shows
 * as "0:2", "Length" as "Lengt". Screvo already sets its own weights (most
 * labels are 700–800), so text is drawn at exactly those weights and every
 * label fits the space it was measured for.
 *
 * Both contexts need it: React Native creates its views from the application
 * context, and dialogs and system UI hang off the activity's.
 */
const { withMainActivity, withMainApplication } = require("@expo/config-plugins");

const MARKER = "// screvo: no font weight adjustment";

const method = (cls) => `
  ${MARKER}
  override fun attachBaseContext(newBase: android.content.Context) {
    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.S) {
      val config = android.content.res.Configuration(newBase.resources.configuration)
      config.fontWeightAdjustment = 0
      super.attachBaseContext(newBase.createConfigurationContext(config))
    } else {
      super.attachBaseContext(newBase)
    }
  }
`;

function inject(src, classHead, label) {
  if (src.language !== "kt") throw new Error(`withNoFontWeightAdjustment expects a Kotlin ${label}`);
  if (src.contents.includes(MARKER)) return;
  src.contents = src.contents.replace(classHead, (head) => head + method(label));
  if (!src.contents.includes(MARKER)) {
    throw new Error(`withNoFontWeightAdjustment could not find the ${label} class`);
  }
}

module.exports = function withNoFontWeightAdjustment(config) {
  config = withMainActivity(config, (cfg) => {
    inject(cfg.modResults, /class MainActivity : ReactActivity\(\) \{\n/, "MainActivity");
    return cfg;
  });
  return withMainApplication(config, (cfg) => {
    inject(cfg.modResults, /class MainApplication : Application\(\), ReactApplication \{\n/, "MainApplication");
    return cfg;
  });
};
