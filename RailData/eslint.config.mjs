import js from "@eslint/js";
import globals from "globals";

export default [
    { ignores: ["AutoSV/**", "archive/**", "database/**", "temp/**", "coverage/**"] },
    js.configs.recommended,
    {
        files: ["src/**/*.js", "scripts/**/*.js", "tests/**/*.js", "test-support/**/*.js"],
        languageOptions: { sourceType: "commonjs", globals: globals.node },
    },
    {
        files: ["frontend/**/*.js"],
        languageOptions: {
            sourceType: "script",
            globals: { ...globals.browser, RailTime: "readonly", railSession: "readonly" },
        },
    },
    {
        files: ["frontend/playground/app.js"],
        languageOptions: { globals: { module: "readonly", renderNationwideMap: "readonly" } },
    },
    {
        files: ["frontend/playground/live-map.js"],
        languageOptions: { globals: { L: "readonly" } },
    },
    {
        rules: {
            "no-unused-vars": ["error", { argsIgnorePattern: "^_", ignoreRestSiblings: true }],
        },
    },
];
