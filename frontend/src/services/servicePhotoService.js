import { supabase } from './supabase';
import { uploadDeduplicatedProductPhoto } from './productPhotoCache';

// Same shared bucket the product photos use (AddProductModal, inventory quick photo).
const SERVICE_PHOTO_BUCKET = 'product-photos';

// First photo is the cover shown on lists and on the customer's Book screen.
export const serviceCoverImage = (service) => {
  const first = Array.isArray(service?.images) ? service.images.find(Boolean) : null;
  return first || service?.image_url || null;
};

// Direct browser -> Supabase Storage upload; returns the public URL. Does not
// touch the product row — saveServiceImages does that.
export const uploadServicePhoto = async (productId, file) => {
  return uploadDeduplicatedProductPhoto({ file, bucket: SERVICE_PHOTO_BUCKET });
};

export const saveServiceImages = async (productId, images) => {
  const { error } = await supabase.from('products').update({ images }).eq('id', productId);
  if (error) throw error;
  return images;
};

export const saveServiceDetails = async (productId, { name, description }) => {
  const { error } = await supabase.from('products').update({ name, description }).eq('id', productId);
  if (error) throw error;
};
