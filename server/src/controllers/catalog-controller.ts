import type { RequestHandler } from 'express';
import { z } from 'zod';
import { presentProduct } from '../http/presenters.ts';
import { parsePathId, parseWith } from '../http/validation.ts';
import type { CatalogService } from '../services/catalog-service.ts';

/** Unknown query parameters are ignored (z.object strips them); a repeated parameter is an array and fails. */
const productsQuery = z.object({
  search: z
    .string()
    .trim()
    .max(100)
    .transform((value) => (value === '' ? undefined : value))
    .optional(),
  categoryId: z
    .string()
    .regex(/^[1-9]\d{0,15}$/, { error: 'Must be a positive integer' })
    .transform(Number)
    .refine(Number.isSafeInteger, { error: 'Must be a positive integer' })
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
