"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { ApiEnvelope } from "@/lib/api";

type UploadState = { phase: "uploading" } | { phase: "saved"; id: string } | { phase: "error"; message: string };

export function ProductPhoto({ productId, name, photoId, canAdd }: { productId: string; name: string; photoId?: string; canAdd: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const [upload, setUpload] = useState<UploadState | null>(null);
  const image = photoId ?? (upload?.phase === "saved" ? upload.id : null);
  const uploading = upload?.phase === "uploading";

  async function uploadPhoto(file?: File) {
    if (!file || pending.current) return;
    pending.current = true;
    setUpload({ phase: "uploading" });
    const body = new FormData();
    body.append("file", file);
    try {
      const response = await fetch(`/api/inventory/products/${productId}/photo`, { method: "POST", body });
      const result = await response.json().catch(() => null) as ApiEnvelope<{ id: string }> | null;
      if (!response.ok || !result?.success || !result.data) {
        setUpload({ phase: "error", message: result?.error ?? "Photo upload failed. Try again." });
        if (response.status === 409) router.refresh();
        return;
      }
      setUpload({ phase: "saved", id: result.data.id });
      router.refresh();
    } catch {
      setUpload({ phase: "error", message: "Photo upload failed. Try again." });
    } finally {
      pending.current = false;
    }
  }

  return (
    <div className="w-28 shrink-0">
      <div className="h-36 overflow-hidden rounded-md bg-gold-wash" aria-busy={uploading}>
        {image ? (
          // eslint-disable-next-line @next/next/no-img-element -- authenticated GridFS photo
          <img src={`/api/uploads/${image}?size=thumb`} alt={name} className="h-full w-full object-cover" />
        ) : canAdd ? (
          <>
            <button type="button" disabled={uploading} onClick={() => input.current?.click()}
              className="flex h-full w-full flex-col items-center justify-center gap-1 rounded-md border border-dashed border-gold/60 p-2 text-center text-xs font-semibold text-ink focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gold disabled:cursor-wait">
              {uploading ? "Uploading photo…" : <><span className="text-xl leading-none text-gold" aria-hidden="true">+</span>Upload photo</>}
            </button>
            <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" aria-label="Choose a product photo" hidden
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                void uploadPhoto(file);
              }} />
          </>
        ) : <div className="flex h-full items-center justify-center text-xs text-gold">No photo</div>}
      </div>
      <p role="status" className={uploading ? "sr-only" : "mt-1 text-center text-xs font-semibold text-leaf"}>
        {uploading ? "Uploading product photo" : upload?.phase === "saved" ? "Photo saved" : ""}
      </p>
      {upload?.phase === "error" && <p role="alert" className="mt-1 break-words text-xs text-madder">{upload.message}</p>}
    </div>
  );
}
