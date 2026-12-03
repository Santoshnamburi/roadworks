export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, message: string, code = 'error', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg: string, details?: unknown) =>
  new ApiError(400, msg, 'bad_request', details);
export const unauthorized = (msg = 'Authentication required') =>
  new ApiError(401, msg, 'unauthorized');
export const forbidden = (msg = 'You do not have permission to perform this action') =>
  new ApiError(403, msg, 'forbidden');
export const notFound = (msg = 'Resource not found') => new ApiError(404, msg, 'not_found');
export const conflict = (msg: string, details?: unknown) =>
  new ApiError(409, msg, 'conflict', details);
export const unprocessable = (msg: string, details?: unknown) =>
  new ApiError(422, msg, 'unprocessable_entity', details);
