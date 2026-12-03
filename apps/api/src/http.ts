/** Expected HTTP outcomes used by compatibility routes, independent of a UI framework. */
export class ApiHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiHttpError";
  }
}

export class ApiRedirect {
  constructor(
    readonly status: number,
    readonly location: string,
  ) {}
}

export function httpError(status: number, message = `Error: ${status}`): never {
  throw new ApiHttpError(status, message);
}

export function redirectTo(status: number, location: string): never {
  throw new ApiRedirect(status, location);
}
