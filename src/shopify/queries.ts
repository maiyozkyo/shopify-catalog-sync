// GraphQL documents used by the sync. Modeled on Admin GraphQL 2026-10; verify on a development store before going live.

export const LOCATIONS = `query Locations {
  locations(first: 20) { nodes { id name } }
}`;

export const PRODUCTS = `query Products($after: String) {
  products(first: 50, after: $after) {
    nodes {
      id handle title vendor productType tags status
      variants(first: 100) {
        nodes {
          id sku price
          selectedOptions { name value }
          inventoryItem {
            id
            inventoryLevels(first: 10) {
              nodes { location { id } quantities(names: ["available"]) { name quantity } }
            }
          }
        }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

export const PRODUCT_SET = `mutation ProductSet($input: ProductSetInput!) {
  productSet(input: $input, synchronous: true) {
    product { id handle }
    userErrors { field message code }
  }
}`;

export const PRODUCT_UPDATE = `mutation ProductUpdate($product: ProductUpdateInput!) {
  productUpdate(product: $product) {
    product { id status }
    userErrors { field message }
  }
}`;

export const VARIANTS_BULK_UPDATE = `mutation VariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkUpdate(productId: $productId, variants: $variants) {
    productVariants { id price }
    userErrors { field message code }
  }
}`;

export const VARIANTS_BULK_CREATE = `mutation VariantsBulkCreate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
  productVariantsBulkCreate(productId: $productId, variants: $variants) {
    productVariants { id sku }
    userErrors { field message code }
  }
}`;

export const INVENTORY_SET = `mutation InventorySet($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
  inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
    inventoryAdjustmentGroup { id }
    userErrors { field message code }
  }
}`;

export const STAGED_UPLOADS = `mutation StagedUploads($input: [StagedUploadInput!]!) {
  stagedUploadsCreate(input: $input) {
    stagedTargets { url resourceUrl parameters { name value } }
    userErrors { field message }
  }
}`;

export const BULK_RUN = `mutation BulkRun($mutation: String!, $stagedUploadPath: String!) {
  bulkOperationRunMutation(mutation: $mutation, stagedUploadPath: $stagedUploadPath) {
    bulkOperation { id status }
    userErrors { field message code }
  }
}`;

export const BULK_STATUS = `query BulkStatus($id: ID!) {
  node(id: $id) { ... on BulkOperation { id status errorCode objectCount url } }
}`;
