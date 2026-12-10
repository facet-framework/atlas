import "i18next";

declare module "i18next" {
  interface CustomTypeOptions {
    /** Labels are looked up by keys computed at run time, so `t()` cannot demand
     * the variables of one particular string; this is the i18next 26 typing. */
    strictInterpolationChecks: false;
  }
}
