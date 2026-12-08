// A test's fixture sources: these name files that only exist once written.
const esm = 'import value from "./in-single-quotes.js";';
const cjs = "const value = require(\"./in-double-quotes.js\");";
const isQuote = /["'`]/;
const template = `
import { other } from "./in-template.js";
${await import("./in-template-expression.js")}
export * from "../in-template-tail.js";
`;

import "./absent-real.js";

export { cjs, esm, isQuote, template };
