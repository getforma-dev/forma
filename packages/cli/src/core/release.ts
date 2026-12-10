// Release switches (plan D56).
//
// MCP_DOOR: 3.2.1 is the CLI door; 3.2.2 sets it to true after its bug bash
// stage (D56). The MCP code ships in 3.2.1's tarball, and `forma mcp` still
// runs when a person launches it, but while this is false `forma agents` and
// `forma new` write no .mcp.json, print no MCP or client opt-in lines, and
// `forma agents --check` does not require one.
export const MCP_DOOR = false;

/** Whether the MCP door is on. The one accessor, so tests can mock both values. */
export function mcpDoor(): boolean {
  return MCP_DOOR;
}
