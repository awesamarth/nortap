// mppx lazily imports `@modelcontextprotocol/sdk/types.js` for MCP payments, which nortap never
// uses. wrangler.jsonc aliases it here so the Worker bundles without installing the MCP SDK.
export class McpError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message)
  }
}
