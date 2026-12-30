import React, { useState, useEffect, useRef } from 'react';
import {
  Package,
  Plus,
  Edit2,
  Trash2,
  Search,
  Filter,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  X,
  Eye,
  EyeOff,
  Image,
  DollarSign,
  Upload,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { adminApi } from '../services/adminApi';
import { fmt, updateSingleLiveProduct } from '../data/products';
import StatusBadge from './StatusBadge';

export default function AdminProducts({ currentUser, isActive = true }) {
  const [products, setProducts] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, limit: 20, totalCount: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    if (!successMsg) return;
    const t = setTimeout(() => setSuccessMsg(''), 3500);
    return () => clearTimeout(t);
  }, [successMsg]);

  // Search & Filter
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');

  // Add / Edit Modal State
  const [showModal, setShowModal] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [formLoading, setFormLoading] = useState(false);
  const [formError, setFormError] = useState('');

  // Form Fields
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Cockpit frames');
  const [priceInr, setPriceInr] = useState('');
  const [originalPriceInr, setOriginalPriceInr] = useState('');
  const [stockQuantity, setStockQuantity] = useState('20');
  const [specDescription, setSpecDescription] = useState('');
  const [images, setImages] = useState(['/hero-backdrop-hd.jpg']);
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [imageUrlInput, setImageUrlInput] = useState('');
  const [imageMeta, setImageMeta] = useState(null);
  const [isAvailable, setIsAvailable] = useState(true);

  // Deactivate / Delete Confirmation State
  const [productToDelete, setProductToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const isSupport = false;
  const isActiveRef = useRef(isActive);
  const dirtyRef = useRef(false);
  const lastMutationAtRef = useRef(0);
  const queryRef = useRef({ page: 1, search: '', categoryFilter: 'ALL' });

  queryRef.current = {
    page: pagination.page || 1,
    search,
    categoryFilter
  };

  const loadProducts = async (page = 1, { silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await adminApi.getProducts({
        page,
        limit: 20,
        search: queryRef.current.search,
        category: queryRef.current.categoryFilter
      });
      setProducts(res?.data?.products || []);
      setPagination(res?.data?.pagination || { page: 1, limit: 20, totalCount: 0, totalPages: 1 });
    } catch (err) {
      if (!silent) setError(err.message || 'Failed to load catalog products.');
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    isActiveRef.current = isActive;
    if (isActive && dirtyRef.current) {
      dirtyRef.current = false;
      loadProducts(queryRef.current.page, { silent: true });
    }
  }, [isActive]);

  useEffect(() => {
    loadProducts(1);
  }, [categoryFilter]);

  useEffect(() => {
    const handleLive = () => {
      // Skip immediate WebSocket self-echo right after a local mutation already refreshed
      if (Date.now() - lastMutationAtRef.current < 1500) return;
      if (!isActiveRef.current) {
        dirtyRef.current = true;
        return;
      }
      loadProducts(queryRef.current.page, { silent: true });
    };
    window.addEventListener('slidesociety:products-updated', handleLive);
    return () => window.removeEventListener('slidesociety:products-updated', handleLive);
  }, []);

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    loadProducts(1);
  };

  // Open Create Modal
  const handleOpenCreate = () => {
    if (isSupport) return;
    setIsEditing(false);
    setEditingId(null);
    setId('');
    setName('');
    setCategory('Cockpit frames');
    setPriceInr('');
    setOriginalPriceInr('');
    setStockQuantity('20');
    setSpecDescription('');
    setImages(['/hero-backdrop-hd.jpg']);
    setActiveImageIndex(0);
    setImageUrlInput('');
    setImageMeta(null);
    setIsAvailable(true);
    setFormError('');
    setShowModal(true);
  };

  // Open Edit Modal
  const handleOpenEdit = (p) => {
    if (isSupport) return;
    setIsEditing(true);
    setEditingId(p.id);
    setId(p.id);
    setName(p.name || p.title || '');
    setCategory(p.category || 'Cockpit frames');
    setPriceInr(String(p.priceInr || p.price || ''));
    setOriginalPriceInr(
      p.originalPriceInr !== null && p.originalPriceInr !== undefined && Number(p.originalPriceInr) > 0
        ? String(p.originalPriceInr)
        : ''
    );
    setStockQuantity(String(p.stockQuantity !== undefined ? p.stockQuantity : 20));
    setSpecDescription(p.specDescription || p.description || '');
    const initialImages = Array.isArray(p.images) && p.images.length > 0
      ? p.images
      : [p.imageUrl || '/hero-backdrop-hd.jpg'];
    setImages(initialImages);
    setActiveImageIndex(0);
    setImageUrlInput('');
    setImageMeta(null);
    setIsAvailable(Boolean(p.isAvailable));
    setFormError('');
    setShowModal(true);
  };

  // Compress uploaded photo cleanly (max 1000px, WebP q=0.80 with JPEG fallback) so uploads stay ~100-250 KB
  const compressImageToDataUrl = (file) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image file from device.'));
      reader.onload = (event) => {
        const rawDataUrl = event.target?.result;
        if (!rawDataUrl) return reject(new Error('Empty image file.'));
        if (file.type === 'image/svg+xml' || file.type === 'image/gif') {
          return resolve(rawDataUrl);
        }

        const img = new window.Image();
        img.onerror = () => resolve(rawDataUrl);
        img.onload = () => {
          const maxDim = 1000;
          let { naturalWidth: w, naturalHeight: h } = img;
          if (w > maxDim || h > maxDim) {
            const scale = maxDim / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve(rawDataUrl);
          ctx.drawImage(img, 0, 0, w, h);

          // Prefer WebP (much smaller than PNG/JPEG), fall back to JPEG if browser lacks WebP encoder
          let compressed = canvas.toDataURL('image/webp', 0.8);
          if (!compressed || !compressed.startsWith('data:image/webp')) {
            compressed = canvas.toDataURL('image/jpeg', 0.8);
          }

          resolve(compressed && compressed.length < rawDataUrl.length ? compressed : rawDataUrl);
        };
        img.src = rawDataUrl;
      };
      reader.readAsDataURL(file);
    });

  // Handle Multi-Image File Upload from device (up to 8 photos per product)
  const handleImageFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    const validTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'];
    const remainingSlots = 8 - images.filter((u) => u && u !== '/hero-backdrop-hd.jpg').length;
    if (remainingSlots <= 0) {
      setFormError('Maximum 8 photos allowed per product. Remove a photo first.');
      return;
    }

    const selectedFiles = files.slice(0, remainingSlots);
    setFormError('');

    for (const file of selectedFiles) {
      if (!validTypes.includes(file.type) && !file.type.startsWith('image/')) {
        setFormError('Unsupported format. Please upload PNG, JPG, JPEG, WEBP, or GIF images.');
        continue;
      }
      if (file.size > 10 * 1024 * 1024) {
        setFormError('One or more images exceed the 10MB limit. Please choose smaller files.');
        continue;
      }

      try {
        const result = await compressImageToDataUrl(file);
        setImages((prev) => {
          const base = prev.filter((u) => u && u !== '/hero-backdrop-hd.jpg');
          if (base.length >= 8) return base;
          const next = [...base, result];
          setActiveImageIndex(next.length - 1);
          return next;
        });
      } catch (err) {
        setFormError(err.message || 'Failed to process image file.');
      }
    }
  };

  const handleAddImageUrl = () => {
    const trimmed = imageUrlInput.trim();
    if (!trimmed) return;
    setFormError('');
    setImages((prev) => {
      const base = prev.filter((u) => u && u !== '/hero-backdrop-hd.jpg');
      if (base.length >= 8) {
        setFormError('Maximum 8 photos allowed per product.');
        return base;
      }
      const next = [...base, trimmed];
      setActiveImageIndex(next.length - 1);
      return next;
    });
    setImageUrlInput('');
  };

  const handleRemoveImage = (idx) => {
    setImages((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      setActiveImageIndex((cur) => Math.max(0, Math.min(cur, next.length - 1)));
      return next;
    });
    setImageMeta(null);
  };

  const handleSetPrimaryImage = (idx) => {
    if (idx === 0) return;
    setImages((prev) => {
      const copy = [...prev];
      const [chosen] = copy.splice(idx, 1);
      return [chosen, ...copy];
    });
    setActiveImageIndex(0);
  };

  // Handle Form Submission
  const handleFormSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setSuccessMsg('');

    // Form Validations
    if (!name.trim()) {
      setFormError('Product name is required.');
      return;
    }
    const numPrice = Number(priceInr);
    if (isNaN(numPrice) || numPrice <= 0) {
      setFormError('Current / offer price must be greater than zero.');
      return;
    }
    const trimmedOriginal = originalPriceInr.trim();
    const numOriginalPrice = trimmedOriginal !== '' ? Number(trimmedOriginal) : null;
    if (numOriginalPrice !== null) {
      if (isNaN(numOriginalPrice) || numOriginalPrice <= 0) {
        setFormError('Normal / MRP price must be greater than zero.');
        return;
      }
      if (numOriginalPrice < numPrice) {
        setFormError('Normal / MRP price must be greater than or equal to the current offer price.');
        return;
      }
    }
    const numStock = parseInt(stockQuantity, 10);
    if (isNaN(numStock) || numStock < 0) {
      setFormError('Stock quantity cannot be negative.');
      return;
    }
    const cleanedImages = images.map((u) => u.trim()).filter(Boolean);
    if (cleanedImages.length === 0) {
      setFormError('At least one product photo is required.');
      return;
    }

    setFormLoading(true);

    try {
      let savedProduct = null;
      if (isEditing) {
        const res = await adminApi.updateProduct(editingId, {
          name: name.trim(),
          category: category.trim(),
          priceInr: numPrice,
          originalPriceInr: numOriginalPrice,
          stockQuantity: numStock,
          specDescription: specDescription.trim(),
          imageUrl: cleanedImages[0],
          images: cleanedImages,
          isAvailable
        });
        savedProduct = res?.data?.product || {
          id: editingId,
          name: name.trim(),
          category: category.trim(),
          priceInr: numPrice,
          originalPriceInr: numOriginalPrice,
          stockQuantity: numStock,
          specDescription: specDescription.trim(),
          imageUrl: cleanedImages[0],
          images: cleanedImages,
          isAvailable
        };
        setSuccessMsg(`Product '${name}' updated successfully.`);
      } else {
        const cleanSlug = id.trim().toLowerCase().replace(/[^a-z0-9-]/g, '-');
        if (!cleanSlug) {
          throw new Error('Please enter a valid product identifier slug.');
        }
        const res = await adminApi.createProduct({
          id: cleanSlug,
          name: name.trim(),
          category: category.trim(),
          priceInr: numPrice,
          originalPriceInr: numOriginalPrice,
          stockQuantity: numStock,
          specDescription: specDescription.trim() || 'Precision motorsport simulator hardware.',
          imageUrl: cleanedImages[0],
          images: cleanedImages,
          isAvailable
        });
        savedProduct = res?.data?.product || {
          id: cleanSlug,
          name: name.trim(),
          category: category.trim(),
          priceInr: numPrice,
          originalPriceInr: numOriginalPrice,
          stockQuantity: numStock,
          specDescription: specDescription.trim(),
          imageUrl: cleanedImages[0],
          images: cleanedImages,
          isAvailable
        };
        setSuccessMsg(`New product '${name}' created successfully.`);
      }

      // Immediately propagate updated product to live memory (backend WS handles cross-tab sync)
      if (savedProduct) {
        updateSingleLiveProduct(savedProduct);
      }

      lastMutationAtRef.current = Date.now();
      setShowModal(false);
      loadProducts(pagination.page);
    } catch (err) {
      setFormError(err.message || 'Failed to save product.');
    } finally {
      setFormLoading(false);
    }
  };

  // Handle Deactivate / Delete
  const handleConfirmDelete = async () => {
    if (!productToDelete || isSupport) return;
    setDeleting(true);
    setError('');

    try {
      const res = await adminApi.deleteProduct(productToDelete.id);
      setSuccessMsg(res.message || `Product '${productToDelete.name}' processed successfully.`);

      setProductToDelete(null);
      if (!res?.data?.alreadyDeactivated) {
        lastMutationAtRef.current = Date.now();
        loadProducts(pagination.page);
      }
    } catch (err) {
      setError(err.message || 'Failed to deactivate product.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* ======================================================== */}
      {/* ACTION & FILTER BAR                                      */}
      {/* ======================================================== */}
      <div className="p-4 rounded-2xl bg-white border border-slate-200 shadow-sm flex flex-col sm:flex-row gap-3 items-center justify-between">
        {/* Search */}
        <form onSubmit={handleSearchSubmit} className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search products..."
            className="w-full bg-white border border-slate-300 rounded-xl pl-10 pr-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#e50914] transition-colors"
          />
        </form>

        <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
          {/* Category Filter */}
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#e50914] transition-colors"
          >
            <option value="ALL">All Categories</option>
            <option value="done">done (Pending Review)</option>
            <option value="Wheelbase">Wheelbase</option>
            <option value="Steering Wheel">Steering Wheel</option>
            <option value="Pedals">Pedals</option>
            <option value="Cockpit">Cockpit</option>
            <option value="Motion System">Motion System</option>
            <option value="Monitor Stand">Monitor Stand</option>
            <option value="Seat">Seat</option>
            <option value="Shifter">Shifter</option>
            <option value="Handbrake">Handbrake</option>
            <option value="Monitor">Monitor</option>
            <option value="Sim PC">Sim PC</option>
            <option value="Accessories">Accessories</option>
            <option value="Cockpit frames">Cockpit frames (Legacy)</option>
            <option value="Racing seats">Racing seats (Legacy)</option>
            <option value="Wheel bases">Wheel bases (Legacy)</option>
            <option value="Bundles">Bundles</option>
          </select>

          {/* Add Product Button (ADMIN only) */}
          {!isSupport && (
            <button
              type="button"
              onClick={handleOpenCreate}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#e50914] hover:bg-[#ff1801] text-white font-bold text-xs uppercase tracking-wider transition-all shadow-md shadow-[#e50914]/20"
            >
              <Plus className="w-4 h-4" />
              <span>Add Product</span>
            </button>
          )}
        </div>
      </div>

      {/* Success Notification */}
      {successMsg && (
        <div className="px-4 py-3 rounded-lg bg-white border border-slate-200 border-l-4 border-l-emerald-600 text-slate-800 text-xs flex items-center justify-between font-medium shadow-sm">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg('')} className="text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Error Notification */}
      {error && (
        <div className="px-4 py-3 rounded-lg bg-white border border-slate-200 border-l-4 border-l-rose-600 text-slate-800 text-xs flex items-center justify-between font-medium shadow-sm">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button type="button" onClick={() => setError('')} className="text-slate-400 hover:text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ======================================================== */}
      {/* PRODUCTS TABLE                                           */}
      {/* ======================================================== */}
      <div className="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4">
        {loading ? (
          <div className="py-16 text-center text-slate-500 flex flex-col items-center justify-center space-y-2">
            <RefreshCw className="w-5 h-5 animate-spin text-[#e50914]" />
            <span className="text-xs font-medium text-slate-600">Loading Catalog Products...</span>
          </div>
        ) : products.length === 0 ? (
          <div className="py-16 text-center text-slate-400 text-sm font-medium">
            No products found matching the criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-semibold text-xs uppercase tracking-wider bg-slate-50/50">
                  <th className="py-3 px-3">Product</th>
                  <th className="py-3 px-3">Category</th>
                  <th className="py-3 px-3">Price</th>
                  <th className="py-3 px-3">Stock</th>
                  <th className="py-3 px-3">Availability</th>
                  <th className="py-3 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((prod) => (
                  <tr key={prod.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3.5 px-3">
                      <div className="flex items-center gap-3">
                        <div className="relative shrink-0">
                          <img
                            src={prod.imageUrl || '/hero-backdrop-hd.jpg'}
                            alt={prod.name}
                            className="w-10 h-10 rounded-lg object-contain object-center bg-slate-100 border border-slate-200 p-0.5"
                            onError={(e) => {
                              e.target.src = '/hero-backdrop-hd.jpg';
                            }}
                          />
                          {Array.isArray(prod.images) && prod.images.length > 1 && (
                            <span className="absolute -top-1.5 -right-1.5 px-1.5 py-0.2 rounded-full bg-slate-900 text-white text-[9px] font-bold leading-4 shadow-sm">
                              +{prod.images.length - 1}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate max-w-xs">{prod.name}</div>
                          <div className="text-xs text-slate-500 truncate">{prod.id}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-3 text-slate-600 text-xs">
                      {prod.category}
                    </td>
                    <td className="py-3.5 px-3 font-bold text-slate-900">
                      <div>{fmt(prod.priceInr || prod.price)}</div>
                      {Number(prod.originalPriceInr) > Number(prod.priceInr || prod.price) && (
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="text-[11px] font-normal text-slate-400 line-through">
                            {fmt(prod.originalPriceInr)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-rose-50 text-[#e50914] text-[9px] font-bold">
                            {Math.round(((Number(prod.originalPriceInr) - Number(prod.priceInr || prod.price)) / Number(prod.originalPriceInr)) * 100)}% OFF
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-xs">
                      <span className={prod.stockQuantity <= 0 ? 'text-rose-600 font-bold' : prod.stockQuantity <= 5 ? 'text-amber-600 font-bold' : 'text-slate-600'}>
                        {prod.stockQuantity} units
                      </span>
                    </td>
                    <td className="py-3.5 px-3">
                      <StatusBadge
                        status={prod.isAvailable ? 'ACTIVE' : 'CANCELLED'}
                        label={prod.isAvailable ? 'Active' : 'Deactivated'}
                      />
                    </td>
                    <td className="py-3.5 px-3 text-right">
                      {!isSupport ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(prod)}
                            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 hover:text-slate-900 border border-slate-200 transition-colors"
                            title="Edit Product"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setProductToDelete(prod)}
                            className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 hover:text-rose-700 border border-rose-200 transition-colors"
                            title="Deactivate / Delete"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">Read Only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Controls */}
        {!loading && pagination.totalCount > 0 && (
          <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600">
            <div>
              Showing{' '}
              <span className="font-bold text-slate-900">
                {(pagination.page - 1) * pagination.limit + 1}
              </span>
              –
              <span className="font-bold text-slate-900">
                {Math.min(pagination.page * pagination.limit, pagination.totalCount)}
              </span>{' '}
              of <span className="font-bold text-slate-900">{pagination.totalCount}</span> products
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={pagination.page <= 1}
                onClick={() => loadProducts(pagination.page - 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 border border-slate-200 font-semibold transition-colors"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>

              <span className="px-2 font-semibold text-slate-700">
                Page {pagination.page} of {pagination.totalPages}
              </span>

              <button
                type="button"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => loadProducts(pagination.page + 1)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 border border-slate-200 font-semibold transition-colors"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ======================================================== */}
      {/* ADD / EDIT PRODUCT MODAL                                 */}
      {/* ======================================================== */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div onClick={() => setShowModal(false)} className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" />

          <div className="relative z-10 w-full max-w-lg bg-white border border-slate-200 rounded-3xl p-4 sm:p-8 shadow-2xl max-h-[92dvh] flex flex-col">
            <div className="flex items-center justify-between pb-4 border-b border-slate-200 mb-5 shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-[#e50914]" />
                <h3 className="font-bold text-xl text-slate-900 tracking-tight">
                  {isEditing ? `Edit Product: ${name}` : 'Add Catalog Product'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs mb-4 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleFormSubmit} className="flex-1 overflow-y-auto space-y-4 pr-1">
              {!isEditing && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Product Slug ID (lowercase-hyphens)
                  </label>
                  <input
                    type="text"
                    required
                    value={id}
                    onChange={(e) => setId(e.target.value)}
                    placeholder="e.g. active-pedal-v2"
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#e50914]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Product Name / Title
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. ActiveForce Haptic Pedal Upgrade"
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#e50914]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#e50914]"
                  >
                    <option value="done">done (Pending Review)</option>
                    <option value="Wheelbase">Wheelbase</option>
                    <option value="Steering Wheel">Steering Wheel</option>
                    <option value="Pedals">Pedals</option>
                    <option value="Cockpit">Cockpit</option>
                    <option value="Motion System">Motion System</option>
                    <option value="Monitor Stand">Monitor Stand</option>
                    <option value="Seat">Seat</option>
                    <option value="Shifter">Shifter</option>
                    <option value="Handbrake">Handbrake</option>
                    <option value="Monitor">Monitor</option>
                    <option value="Sim PC">Sim PC</option>
                    <option value="Accessories">Accessories</option>
                    <option value="Cockpit frames">Cockpit frames (Legacy)</option>
                    <option value="Racing seats">Racing seats (Legacy)</option>
                    <option value="Wheel bases">Wheel bases (Legacy)</option>
                    <option value="Bundles">Bundles</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Normal / MRP Price (₹, Optional)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    value={originalPriceInr}
                    onChange={(e) => setOriginalPriceInr(e.target.value)}
                    placeholder="Leave empty for no offer"
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#e50914]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Current / Offer Price (INR ₹)
                </label>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    required
                    value={priceInr}
                    onChange={(e) => setPriceInr(e.target.value)}
                    placeholder="e.g. 11000"
                    className="flex-1 bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#e50914]"
                  />
                  {originalPriceInr.trim() !== '' && Number(originalPriceInr) > Number(priceInr) && Number(priceInr) > 0 && (
                    <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs shrink-0">
                      <span className="text-slate-400 line-through font-medium">{fmt(Number(originalPriceInr))}</span>
                      <span className="font-bold text-slate-900">{fmt(Number(priceInr))}</span>
                      <span className="px-1.5 py-0.5 rounded bg-[#e50914] text-white text-[10px] font-bold">
                        {Math.round(((Number(originalPriceInr) - Number(priceInr)) / Number(originalPriceInr)) * 100)}% OFF
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Stock Quantity
                  </label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={stockQuantity}
                    onChange={(e) => setStockQuantity(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-[#e50914]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Catalog Availability
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsAvailable(!isAvailable)}
                    className={`w-full py-2 px-3 rounded-xl border text-xs font-semibold uppercase transition-all flex items-center justify-center gap-2 ${
                      isAvailable
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-slate-100 border-slate-300 text-slate-600'
                    }`}
                  >
                    {isAvailable ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>{isAvailable ? 'Active' : 'Disabled'}</span>
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Product Photos ({images.length}/8)
                  </label>
                  {images.length > 1 && (
                    <span className="text-[11px] text-slate-500">
                      Photo #1 is the cover photo
                    </span>
                  )}
                </div>

                {/* Live Photo Preview Box */}
                <div className="mb-2 relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50 h-48 flex items-center justify-center p-2">
                  {images[activeImageIndex] ? (
                    <img
                      src={images[activeImageIndex]}
                      alt={`Product preview ${activeImageIndex + 1}`}
                      className="w-full h-full object-contain object-center"
                      onLoad={(e) => {
                        if (e.target.naturalWidth && e.target.naturalHeight) {
                          setImageMeta({
                            width: e.target.naturalWidth,
                            height: e.target.naturalHeight,
                            ratio: (e.target.naturalWidth / e.target.naturalHeight).toFixed(3)
                          });
                        }
                      }}
                      onError={(e) => {
                        e.currentTarget.onerror = null;
                        e.currentTarget.src = '/hero-backdrop-hd.jpg';
                      }}
                    />
                  ) : (
                    <div className="flex flex-col items-center justify-center text-slate-400 gap-1.5">
                      <Image className="w-8 h-8 opacity-40" />
                      <span className="text-xs">No photos selected</span>
                    </div>
                  )}

                  {images[activeImageIndex] && imageMeta && (
                    <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-white/90 backdrop-blur-md border border-slate-200 text-xs font-medium text-slate-700 pointer-events-none shadow-sm">
                      {imageMeta.width} × {imageMeta.height} px ({imageMeta.ratio}:1)
                    </span>
                  )}

                  {images[activeImageIndex] && (
                    <div className="absolute top-2 right-2 flex items-center gap-1.5">
                      {activeImageIndex > 0 && (
                        <button
                          type="button"
                          onClick={() => handleSetPrimaryImage(activeImageIndex)}
                          className="px-2 py-1 rounded-lg bg-white/95 hover:bg-slate-900 text-slate-700 hover:text-white border border-slate-200 text-[10px] font-semibold transition-colors shadow-sm"
                          title="Make this the main cover photo"
                        >
                          Set Cover
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRemoveImage(activeImageIndex)}
                        className="p-1.5 rounded-lg bg-white/90 hover:bg-rose-50 text-slate-600 hover:text-rose-600 border border-slate-200 transition-colors shadow-sm"
                        title="Remove this photo"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Thumbnail Strip */}
                {images.length > 0 && (
                  <div className="flex items-center gap-2 overflow-x-auto pb-2 mb-2">
                    {images.map((imgSrc, idx) => (
                      <div
                        key={`${idx}-${imgSrc.slice(0, 24)}`}
                        onClick={() => {
                          setActiveImageIndex(idx);
                          setImageMeta(null);
                        }}
                        className={`relative w-14 h-14 rounded-lg border-2 shrink-0 cursor-pointer bg-slate-50 p-0.5 overflow-hidden transition-all ${
                          idx === activeImageIndex
                            ? 'border-[#e50914] shadow-sm'
                            : 'border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        <img
                          src={imgSrc}
                          alt={`Thumbnail ${idx + 1}`}
                          className="w-full h-full object-contain"
                          onError={(e) => {
                            e.currentTarget.onerror = null;
                            e.currentTarget.src = '/hero-backdrop-hd.jpg';
                          }}
                        />
                        {idx === 0 && (
                          <span className="absolute bottom-0 inset-x-0 bg-slate-900/80 text-white text-[8px] font-bold text-center py-0.5">
                            COVER
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Upload from Device (Multiple) or Add URL Controls */}
                <div className="space-y-2">
                  <div>
                    <label className="cursor-pointer flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-semibold text-slate-700 transition-all shadow-sm">
                      <Upload className="w-3.5 h-3.5 text-[#e50914]" />
                      <span>Upload Photo(s) from Device (Select 1 or Multiple)</span>
                      <input
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={handleImageFileUpload}
                      />
                    </label>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-0.5">
                      Or Add Photo by Image URL / Path
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={imageUrlInput}
                        onChange={(e) => setImageUrlInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddImageUrl();
                          }
                        }}
                        placeholder="https://... or /hero-backdrop-hd.jpg"
                        className="flex-1 bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#e50914]"
                      />
                      <button
                        type="button"
                        onClick={handleAddImageUrl}
                        className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-[#e50914] text-white text-xs font-semibold transition-colors shrink-0"
                      >
                        + Add URL
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Specifications & Description
                </label>
                <textarea
                  rows="3"
                  value={specDescription}
                  onChange={(e) => setSpecDescription(e.target.value)}
                  placeholder="Technical motorsport specifications..."
                  className="w-full bg-white border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#e50914]"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formLoading}
                  className="px-5 py-2 rounded-xl bg-[#e50914] hover:bg-[#ff1801] disabled:opacity-50 text-white font-bold text-xs uppercase tracking-wider transition-all shadow-md shadow-[#e50914]/20"
                >
                  {formLoading ? 'Saving...' : isEditing ? 'Save Changes' : 'Create Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* DEACTIVATE CONFIRMATION MODAL                            */}
      {/* ======================================================== */}
      {productToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div onClick={() => setProductToDelete(null)} className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" />

          <div className="relative z-10 w-full max-w-md bg-white border border-rose-200 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-4">
            <div className="flex items-center gap-2.5 text-rose-600">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <h3 className="font-bold text-xl text-slate-900 tracking-tight">
                Deactivate / Delete Product
              </h3>
            </div>

            <p className="text-xs text-slate-700 leading-relaxed">
              Are you sure you want to deactivate <strong>{productToDelete.name}</strong>?
            </p>
            <p className="text-[11px] text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200 leading-relaxed">
              <strong>Relational Safety Protection:</strong> If this product is referenced in historical customer orders, it will not be permanently deleted—it will be safely deactivated to preserve invoice and order records.
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setProductToDelete(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-bold text-xs uppercase tracking-wider transition-all"
              >
                {deleting ? 'Processing...' : 'Confirm Deactivation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

