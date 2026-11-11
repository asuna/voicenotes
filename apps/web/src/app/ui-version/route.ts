import { BUILD_VERSION } from '@/build-version.generated';

/**
 * Build identity for the update prompt. GET is prerendered at build time
 * with the generated BUILD_VERSION constant baked into the bundle, so a
 * deployed image always answers with its own version.
 */
export function GET() {
  return Response.json({ version: BUILD_VERSION });
}
