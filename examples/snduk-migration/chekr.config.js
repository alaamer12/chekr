import { defineConfig } from "@chekr/cli";

const migrated = (name, params) => ({
  module: `./.chekr/migrated/${name}.js`,
  target: "source",
  ...(params ? { params } : {}),
});

export default defineConfig({
  targets: {
    source: {
      root: ".",
      include: [
        "apps/**/*.{js,jsx,ts,tsx,json}",
        "packages/**/*.{js,jsx,ts,tsx,json}",
        "package.json",
        "tsconfig.json",
      ],
      exclude: ["**/__tests__/**", "**/*.test.*", "**/*.spec.*", "**/*.stories.*", ".chekr/**"],
      gitignore: false,
    },
    sourceCode: {
      root: ".",
      include: ["apps/**/*.{js,jsx,ts,tsx}", "packages/**/*.{js,jsx,ts,tsx}"],
      exclude: ["**/__tests__/**", "**/*.test.*", "**/*.spec.*", "**/*.stories.*", ".chekr/**"],
      gitignore: false,
    },
  },
  checkers: {
    check_package_boundaries: migrated("check_package_boundaries"),
    check_feature_deps: migrated("check_feature_deps"),
    check_unknown_cast: migrated("check_unknown_cast"),
    check_unused_params: migrated("check_unused_params"),
    check_react_srp: migrated("check_react_srp"),
    check_react_handlers: migrated("check_react_handlers"),
    check_duplicate_interfaces: migrated("check_duplicate_interfaces"),
    check_typia_validation: migrated("check_typia_validation"),
    check_tsconfig_paths: migrated("check_tsconfig_paths"),
    check_literal_unions: migrated("check_literal_unions"),
    check_mixed_concerns: migrated("check_mixed_concerns"),
    "function-duplication": {
      module: "../../packages/cli/__fixtures__/duplication",
      target: "sourceCode",
    },
    check_code_duplication: migrated("check_code_duplication"),
    check_filters_imports: migrated("check_filters_imports"),
    check_filters_usage: migrated("check_filters_usage"),
    check_rn_primitives: migrated("check_rn_primitives"),
    check_expo_symbols_usage: migrated("check_expo_symbols_usage"),
    check_stack_as_primitive: migrated("check_stack_as_primitive"),
    check_stack_as_layout: migrated("check_stack_as_layout"),
    check_translation_usage: migrated("check_translation_usage"),
    check_translation_keys: migrated("check_translation_keys"),
    check_no_stylesheet: migrated("check_no_stylesheet"),
    check_no_inline_style: migrated("check_no_inline_style"),
    check_native_input_props: migrated("check_native_input_props"),
    check_tamagui_animations: migrated("check_tamagui_animations"),
    check_mobile_navigation_paths: migrated("check_mobile_navigation_paths"),
    check_use_countup: migrated("check_use_countup"),
    check_inline_jsx_conditionals: migrated("check_inline_jsx_conditionals"),
    check_no_async_storage: migrated("check_no_async_storage"),
    check_use_text_direction: migrated("check_use_text_direction"),
    check_use_tab_bar_height: migrated("check_use_tab_bar_height"),
    check_flatlist_performance: migrated("check_flatlist_performance"),
    check_catalog_version: migrated("check_catalog_version"),
    check_semantic_colors: migrated("check_semantic_colors"),
    check_duplicate_conditionals: migrated("check_duplicate_conditionals", {
      options: {
        repetitionWeight: 1.5,
        complexityWeight: 1.2,
        crossFileWeight: 1,
        minScore: 50,
      },
    }),
  },
  profiles: {
    review: {
      failFast: false,
      grouping: "auto",
      format: "agent",
    },
  },
  invocations: {
    review: { profile: "review" },
  },
});
