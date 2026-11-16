/**
 * Stops Android's "Bold font" setting from clipping Screvo's text.
 *
 * From Android 12 a phone can ask every app to draw its text heavier
 * (Configuration.fontWeightAdjustment). React Native measures a label at the
 * weight the style asks for, but the TextView then draws it at the heavier,
 * wider weight, so the last letter or two fall outside the box: "0:29" shows
 * as "0:2", "Length" as "Lengt". Screvo already sets its own weights (most
 * labels are 700–800), so the activity draws text at exactly those weights and
 * every label fits the space it was measured for.
 */
const { withMainActivity } = require("@expo/config-plugins");

const MARKER = "// screvo: no font weight adjustment";

const METHOD = `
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

module.exports = function withNoFontWeightAdjustment(config) {
  return withMainActivity(config, (cfg) => {
    const src = cfg.modResults;
    if (src.language !== "kt") {
      throw new Error("withNoFontWeightAdjustment expects a Kotlin MainActivity");
    }
    if (!src.contents.includes(MARKER)) {
      src.contents = src.contents.replace(
        /class MainActivity : ReactActivity\(\) \{\n/,
        (head) => head + METHOD,
      );
      if (!src.contents.includes(MARKER)) {
        throw new Error("withNoFontWeightAdjustment could not find the MainActivity class");
      }
    }
    return cfg;
  });
};
