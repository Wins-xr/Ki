/** Loads the MCP client and transports on first use (see runtime.ts). */
export const loadMcpRuntime = () => import("./runtime.ts");
