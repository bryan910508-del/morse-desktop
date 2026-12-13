// MorseVoiceTranscriptService: a voice message's words, or why there are none.
// confidence (backlog #228 v3): the recognizer's own, 0–1, the segments' weighed by their length; 0 when it gave none.
export type TranscriptResult = { status: 'ok'; text: string; confidence?: number } | { status: 'denied' | 'failed' | 'unavailable' }
