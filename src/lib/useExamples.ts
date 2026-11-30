import { useQuery } from '@tanstack/react-query';
import { entitiesApi } from '@/api/endpoints';
import { examplesFor, type Examples } from '@/lib/examples';

/** Los ejemplos de las casillas para este negocio, según su categoría y subcategorías. */
export function useEntityExamples(entityId: string | undefined): Examples {
  const q = useQuery({ queryKey: ['entity', entityId], queryFn: () => entitiesApi.get(entityId ?? ''), enabled: Boolean(entityId), staleTime: 5 * 60_000 });
  return examplesFor(q.data?.category?.name, q.data?.subcategories?.map((x) => x.name));
}
