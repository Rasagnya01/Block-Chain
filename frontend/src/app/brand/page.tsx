import type { Metadata } from "next";
import BrandWorkspace from "./workspace";

export const metadata: Metadata = { title: "Brand" };

export default function BrandPage() {
  return <BrandWorkspace />;
}
