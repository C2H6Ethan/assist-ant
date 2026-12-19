/** A container or stack name is one plain segment. Anything else never reaches a command, a path or an API call. */
export const isSafeName = (name: string, maxLength = 64): boolean =>
  name.length <= maxLength && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name);

/** Is this the stack that runs the assistant itself? One rule for marking it now and refusing it in S6. */
export const isOwnStack = (stack: string | undefined, ownProject: string): boolean => stack !== undefined && stack === ownProject;
