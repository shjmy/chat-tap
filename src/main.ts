// Chat Tap: thank your supporters on camera, never miss a chatter.
// The front (camera side) celebrates Bits, subs, gifts and raids; the back keeps a "needs you" queue.
import { start } from "./app/app.ts";

function main(): void {
  void start().catch((e: unknown) => console.error(`chattap start: ${String((e as { message?: string } | null)?.message ?? e)}`));
}

main();
