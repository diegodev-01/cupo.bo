import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

const eslintConfig = [
  { ignores: [".next/**", "node_modules/**", ".github/modernize/**"] },
  ...nextCoreWebVitals,
  ...nextTypescript,
];

export default eslintConfig;
