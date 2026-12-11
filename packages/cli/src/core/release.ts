// Release switches (plan D56).
//
// MCP_DOOR: on since 3.2.2 (D56); 3.2.1 was the CLI door. `forma agents` and
// `forma new` write a named client's MCP config or print its entry, and
// `forma agents --check` requires the config. While it is false they do none
// of that, though `forma mcp` still runs when a person launches it.
export const MCP_DOOR = true;

/** Whether the MCP door is on. The one accessor, so tests can mock both values. */
export function mcpDoor(): boolean {
  return MCP_DOOR;
}
