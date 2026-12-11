import { realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Config } from "jest";

const tsJest = (compileJs: boolean): NonNullable<Config["transform"]>[string] => [
  "ts-jest",
  {
    tsconfig: {
      jsx: "react-jsx",
      verbatimModuleSyntax: false,
      noUnusedLocals: false,
      ...(compileJs ? { allowJs: true } : {}),
    },
  },
];

/**
 * What coverage counts: the reader's source, never a spec. Spec support files
 * (`*.spec-support.*`) count. With
 * `projects`, Jest reads these per project, so every project carries them and
 * the root keeps them for the summary.
 */
const coverageFrom = [
  "src/**/*.{ts,tsx}",
  "!src/**/*.stories.tsx",
  "!src/**/*.spec.{ts,tsx}",
  "!src/app/**",
  "!src/fixtures/**",
  "!src/model/fixtures/**",
];
const coveragePathIgnorePatterns = ["/node_modules/", "\\.spec\\.tsx?$"];

const shared = {
  collectCoverageFrom: coverageFrom,
  coveragePathIgnorePatterns,
  testEnvironment: "jest-environment-jsdom",
  setupFilesAfterEnv: ["<rootDir>/jest.setup.ts"],
  moduleDirectories: ["node_modules", "<rootDir>/node_modules"],
  roots: ["<rootDir>/src", "<rootDir>/../plugins"],
} satisfies Config;

const moduleNameMapper = {
  "\\.css$": "<rootDir>/test/styleMock.ts",
  "^@/(.*)$": "<rootDir>/src/$1",
};

/** Specs that run the wiki editor's real BlockNote instance. */
const EDITOR_SPECS = "\\.blocknote\\.spec\\.tsx?$";

/**
 * BlockNote and its markdown stack ship ES modules only. The editor project
 * compiles them for Jest; every other spec keeps node_modules untransformed.
 * One dependency exports only an `import` condition, which Jest's CommonJS
 * resolver does not follow, so it is named by its file.
 */
const blocknote = realpathSync(
  fileURLToPath(new URL("node_modules/@blocknote/core", import.meta.url)),
);
const editorProject: Config = {
  ...shared,
  displayName: "editor",
  testMatch: ["<rootDir>/../plugins/**/*.blocknote.spec.{ts,tsx}"],
  transform: { "^.+\\.(js|mjs|ts|tsx)$": tsJest(true) },
  transformIgnorePatterns: ["/node_modules/\\.pnpm/(react|react-dom|scheduler|typescript)@"],
  moduleNameMapper: {
    ...moduleNameMapper,
    "^@handlewithcare/prosemirror-inputrules$": join(
      blocknote,
      "../../@handlewithcare/prosemirror-inputrules/dist/index.js",
    ),
  },
};

/** Standalone reader and bundled-plugin tests; strict type checking runs separately. */
const config: Config = {
  projects: [
    {
      ...shared,
      displayName: "atlas",
      testMatch: ["<rootDir>/src/**/*.spec.{ts,tsx}", "<rootDir>/../plugins/**/*.spec.{ts,tsx}"],
      testPathIgnorePatterns: ["/node_modules/", EDITOR_SPECS],
      transform: { "^.+\\.(js|ts|tsx)$": tsJest(false) },
      moduleNameMapper,
    },
    editorProject,
  ],
  collectCoverageFrom: coverageFrom,
  coveragePathIgnorePatterns,
  coverageThreshold: {
    global: { statements: 72, branches: 62, functions: 70, lines: 74 },
    "./src/screens/": { statements: 94, branches: 90, functions: 96, lines: 95 },
    "./src/derive.ts": {
      statements: 92,
      branches: 85,
      functions: 95,
      lines: 92,
    },
  },
};

export default config;
