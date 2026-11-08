import type { RequestHandler } from 'express';
import { z } from 'zod';
import { presentProduct } from '../http/presenters.ts';
import { parsePathId, parseWith } from '../http/validation.ts';
import type { CatalogService } from '../services/catalog-service.ts';

/*
 * Unknown query parameters are ignored (z.object strips them); a repeated
 * parameter arrives as an array and fails the string check. Messages are
 * customer-facing and fixed by Build Specification §4.4.
 */
const INVALID_CATEGORY = 'Category must be a positive whole number.';

const productsQuery = z.object({
  search: z
    .string({ error: 'Search must be given only once.' })
    .trim()
    .max(100, { error: 'Search must be at most 100 characters.' })
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
  categoryId: z
    .string({ error: 'Category must be given only once.' })
    .regex(/^[1-9]\d{0,15}$/, { error: INVALID_CATEGORY })
    .transform(Number)
    .refine(Number.isSafeInteger, { error: INVALID_CATEGORY })
    .optional(),
});

export interface CatalogController {
  listProducts: RequestHandler;
  getProduct: RequestHandler;
  listCategories: RequestHandler;
}

export function catalogController(catalog: CatalogService): CatalogController {
  return {
    listProducts: (req, res) => {
      const { search, categoryId } = parseWith(productsQuery, req.query, 'Query');
      const products = catalog.listProducts({
        ...(search === undefined ? {} : { search }),
        ...(categoryId === undefined ? {} : { categoryId }),
      });
      res.status(200).json({ products: products.map(presentProduct) });
    },

    getProduct: (req, res) => {
      const product = catalog.getProduct(parsePathId(req.params.id));
      res.status(200).json({ product: presentProduct(product) });
    },

    listCategories: (_req, res) => {
      res.status(200).json({ categories: catalog.listCategories() });
    },
  };
}
