/**
 * @description Gets a readable message from a thrown value.
 * @param cause What was thrown.
 * @returns The error's message, or the value as text.
 */
export function messageOf(cause: unknown): string {
	return cause instanceof Error ? cause.message : String(cause);
}
