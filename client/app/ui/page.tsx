// The Moonlight gallery, for development only.
import { notFound } from "next/navigation";

import { Gallery } from "./Gallery";

export default function UiGalleryPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Gallery />;
}
