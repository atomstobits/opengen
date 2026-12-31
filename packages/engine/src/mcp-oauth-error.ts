export class McpOAuthError extends Error {
  constructor(
    public code: string,
    message: string,
    public statusCode = 400,
    public reason?: string,
  ) {
    super(message);
    this.name = 'McpOAuthError';
  }
}
