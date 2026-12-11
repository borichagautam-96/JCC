// What a claim's attachment is saved as. The blob URL it is read from has no name of its own.
export const attachmentName = (claimNo, storedPath) => `${claimNo}-attachment.${/\.([a-z0-9]+)$/i.exec(storedPath || '')?.[1]?.toLowerCase() || 'pdf'}`;
