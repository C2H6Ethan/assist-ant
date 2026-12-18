/** True only when the sender and the private chat both are the owner. */
export function isOwner(senderId: number, chatId: number, ownerId: number): boolean {
  return senderId === ownerId && chatId === ownerId;
}
