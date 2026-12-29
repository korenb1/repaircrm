import { createClient } from "@/lib/supabase/server";
import CatalogView from "@/components/catalog/CatalogView";
import type { Bundle, ServiceCatalogItem, ServiceCategory } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function CatalogPage() {
  const supabase = await createClient();

  const [{ data: items }, { data: bundles }, { data: categories }] = await Promise.all([
    supabase.from("service_catalog").select("*").order("kind").order("name"),
    supabase.from("bundles").select("*").order("name"),
    supabase
      .from("service_categories")
      .select("*")
      .order("kind")
      .order("sort_order")
      .order("name"),
  ]);

  return (
    <CatalogView
      items={(items ?? []) as ServiceCatalogItem[]}
      bundles={(bundles ?? []) as Bundle[]}
      categories={(categories ?? []) as ServiceCategory[]}
    />
  );
}
