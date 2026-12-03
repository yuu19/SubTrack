import type { ApiHandler } from "../../../../request-context";
// src/routes/api/r2/[...file]/+server.ts

const publicDebugObjectKeyPattern = /^template-icons\/[a-z0-9-]+\.png$/;

const isPublicDebugObjectKey = (value: string | undefined): value is string =>
  typeof value === "string" && publicDebugObjectKeyPattern.test(value);

export const GET: ApiHandler = async ({ locals, params }) => {
  if (process.env.SUBTRACK_LOCAL_API !== "true") {
    return new Response("Not Found", { status: 404 });
  }

  const { bucket } = locals;
  const fileName = params.file;
  if (!isPublicDebugObjectKey(fileName)) {
    return new Response("Not Found", { status: 404 });
  }

  try {
    const object = await bucket.get(fileName);

    if (object === null) {
      return new Response("File not found", { status: 404 });
    }

    return new Response(object.body, {
      headers: {
        "Content-Type":
          object.httpMetadata?.contentType || "application/octet-stream",
        "Cache-Control": "public, max-age=31536000",
      },
    });
  } catch (error) {
    console.error("Error serving BUCKET file:", error);
    return new Response("Internal Server Error", { status: 500 });
  }
};
