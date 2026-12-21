// Separate config for the CPU check, so `npm test` never runs timing code.
import base from "../../vite.config";

export default { ...base, test: { ...base.test, include: ["tests/bench/**/*.check.ts"] } };
