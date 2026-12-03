// Same-origin by default: in Docker the gateway serves the app and /api together.
// Local dev sets VITE_API_URL in task-dashboard/.env.
export const API_URL: string = import.meta.env.VITE_API_URL ?? ''
