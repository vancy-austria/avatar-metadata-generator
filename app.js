/**
 * Avatar Metadata Generator
 *
 * This file intentionally uses plain browser APIs instead of a framework. The
 * app is meant to be opened directly from index.html, so there is no build step,
 * package manager, local server, or backend dependency.
 *
 * Core idea:
 * - Each logical layer, for example "body" or "hair", has two image folders:
 *   one for the large avatar and one for the pixel character.
 * - Each avatar image variant can be linked to exactly one pixel image variant.
 *   This supports mappings such as body1 -> pixelBody2 and body2 -> pixelBody3.
 * - The exported JSON stores these links in a portable form.
 * - Imported JSON can restore the links immediately, but browsers do not allow
 *   a web page to reopen local image files from saved paths. Users must pick the
 *   folders again; after that, this script reattaches the images to the imported
 *   metadata by matching variant IDs and saved relative paths.
 */
const DEFAULT_LAYERS = ["body", "hair", "clothes"];
const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"];

/**
 * In-memory application state. File objects and object URLs only live for the
 * current browser session; exported JSON stores metadata, not the binary image
 * data itself.
 */
const state = {
  layers: []
};

/**
 * Centralized DOM references. Keeping them in one object makes it easier to see
 * which static elements index.html must provide.
 */
const elements = {
  layers: document.querySelector("#layers"),
  template: document.querySelector("#layerTemplate"),
  avatarPreview: document.querySelector("#avatarPreview"),
  pixelPreview: document.querySelector("#pixelPreview"),
  jsonOutput: document.querySelector("#jsonOutput"),
  importJson: document.querySelector("#importJson"),
  addLayer: document.querySelector("#addLayer"),
  downloadJson: document.querySelector("#downloadJson"),
  copyJson: document.querySelector("#copyJson"),
  randomize: document.querySelector("#randomize"),
  resetLinks: document.querySelector("#resetLinks")
};

function createLayer(name) {
  return {
    id: crypto.randomUUID(),
    name,
    avatarFiles: [],
    pixelFiles: [],
    links: {},
    importedAvatarVariants: [],
    importedLinkDetails: {},
    selectedAvatar: ""
  };
}

/**
 * Convert a file name into a forgiving matching key. This lets files such as
 * "body_01.png", "body 01.png", and "body-01.webp" compare as the same variant
 * when the user clicks Auto-link.
 */
function normalizeVariantName(fileName) {
  const lastDot = fileName.lastIndexOf(".");
  const base = lastDot > -1 ? fileName.slice(0, lastDot) : fileName;
  return base.toLowerCase().replace(/[\s_-]+/g, "");
}

/**
 * Browser folder inputs expose webkitRelativePath in Chromium-based browsers.
 * That relative path is useful because it lets the exported JSON remember which
 * folder a file came from without needing an absolute path.
 */
function displayName(file) {
  return file.webkitRelativePath || file.name;
}

/**
 * The variant ID is the file basename without its extension. This is the stable
 * ID used in the JSON and in the avatar -> pixel mapping dropdowns.
 */
function getVariantId(file) {
  const lastDot = file.name.lastIndexOf(".");
  return lastDot > -1 ? file.name.slice(0, lastDot) : file.name;
}

/**
 * Normalize path separators for comparing stored JSON paths with paths returned
 * by a newly selected folder. Comparisons are case-insensitive to be friendlier
 * on Windows file systems.
 */
function normalizePath(path) {
  return path.replaceAll("\\", "/").toLowerCase();
}

/**
 * Turn a FileList from an <input type="file" webkitdirectory> into a sorted list
 * of image files the app knows how to preview.
 */
function getImageFiles(fileList) {
  return Array.from(fileList)
    .filter((file) => IMAGE_EXTENSIONS.some((extension) => file.name.toLowerCase().endsWith(extension)))
    .sort((a, b) => displayName(a).localeCompare(displayName(b), "en"));
}

/**
 * Object URLs reserve browser memory. Whenever a folder is replaced or a layer
 * is removed, revoke the old URLs so previews do not leak resources.
 */
function revokeUrls(files) {
  files.forEach((file) => {
    if (file.previewUrl) {
      URL.revokeObjectURL(file.previewUrl);
    }
  });
}

/**
 * Wrap File objects with the normalized metadata the rest of the app expects.
 * previewUrl is the only value that lets the browser display the local file.
 */
function withPreviewUrls(files) {
  return files.map((file) => ({
    file,
    name: file.name,
    path: displayName(file),
    variantId: getVariantId(file),
    previewUrl: URL.createObjectURL(file)
  }));
}

/**
 * Imported JSON can define avatar variants before the real image files are
 * selected again. In that case importedAvatarVariants acts as a placeholder list
 * so users can still see and edit the mapping rows.
 */
function getLayerAvatarEntries(layer) {
  return layer.avatarFiles.length ? layer.avatarFiles : layer.importedAvatarVariants;
}

/**
 * Find the imported placeholder that most likely represents a freshly selected
 * avatar file. Variant ID is the strongest match; saved relative path is the
 * fallback when the file was renamed or generated with a different variant ID.
 */
function importedAvatarEntryForFile(layer, fileEntry) {
  return layer.importedAvatarVariants.find((entry) => (
    entry.variantId === fileEntry.variantId ||
    (entry.path && normalizePath(entry.path).endsWith(normalizePath(fileEntry.path)))
  ));
}

/**
 * Resolve which imported avatar variant used a given pixel file path. This is
 * used after the pixel folder is selected again so imported links can point at
 * the new real File entries instead of path-only placeholders.
 */
function importedPixelVariantForFile(layer, fileEntry) {
  const importedMatch = Object.entries(layer.importedLinkDetails).find(([, detail]) => (
    detail.pixelFile && normalizePath(detail.pixelFile).endsWith(normalizePath(fileEntry.path))
  ));

  return importedMatch?.[0] || "";
}

/**
 * After importing JSON and selecting the avatar folder again, copy any imported
 * links from placeholder variant IDs onto the actual selected file entries.
 */
function syncImportedAvatarFiles(layer) {
  if (!layer.importedAvatarVariants.length || !layer.avatarFiles.length) {
    return;
  }

  const nextLinks = { ...layer.links };
  layer.avatarFiles.forEach((fileEntry) => {
    const importedEntry = importedAvatarEntryForFile(layer, fileEntry);
    if (importedEntry && importedEntry.variantId !== fileEntry.variantId) {
      nextLinks[fileEntry.variantId] = nextLinks[importedEntry.variantId] || "";
    }
  });
  layer.links = nextLinks;
}

/**
 * After importing JSON and selecting the pixel folder again, update imported
 * mappings to use the pixel variant IDs found in the freshly selected files.
 */
function syncImportedPixelFiles(layer) {
  if (!Object.keys(layer.importedLinkDetails).length || !layer.pixelFiles.length) {
    return;
  }

  const pixelByImportedAvatarVariant = new Map();
  layer.pixelFiles.forEach((fileEntry) => {
    const avatarVariant = importedPixelVariantForFile(layer, fileEntry);
    if (avatarVariant) {
      pixelByImportedAvatarVariant.set(avatarVariant, fileEntry.variantId);
    }
  });

  if (!pixelByImportedAvatarVariant.size) {
    return;
  }

  const nextLinks = { ...layer.links };
  Object.entries(nextLinks).forEach(([avatarVariant, pixelVariant]) => {
    const resolvedPixelVariant = pixelByImportedAvatarVariant.get(avatarVariant);
    if (resolvedPixelVariant && pixelVariant !== resolvedPixelVariant) {
      nextLinks[avatarVariant] = resolvedPixelVariant;
    }
  });
  layer.links = nextLinks;
}

/**
 * Automatically create avatar -> pixel links for one layer.
 *
 * When overwrite is false, existing imported or manually edited links are kept
 * if their pixel variant still exists. Missing links are filled by normalized
 * filename matching and then by the first available pixel file as a fallback.
 */
function autoLinkLayer(layer, overwrite = false) {
  const pixelByNormalizedName = new Map(
    layer.pixelFiles.map((entry) => [normalizeVariantName(entry.name), entry.variantId])
  );

  const nextLinks = overwrite ? {} : { ...layer.links };
  getLayerAvatarEntries(layer).forEach((entry) => {
    const pixelVariant = pixelByNormalizedName.get(normalizeVariantName(entry.name));
    const currentPixelExists = layer.pixelFiles.some((pixelEntry) => pixelEntry.variantId === nextLinks[entry.variantId]);
    if (overwrite || !currentPixelExists) {
      nextLinks[entry.variantId] = pixelVariant || layer.pixelFiles[0]?.variantId || "";
    }
  });

  layer.links = nextLinks;
  layer.selectedAvatar = layer.selectedAvatar || getLayerAvatarEntries(layer)[0]?.variantId || "";
}

/**
 * Produce the JSON document shown in the metadata panel and downloaded to disk.
 * The JSON intentionally includes both variant IDs and relative file paths:
 * IDs are convenient for game logic, while paths help this editor reconnect the
 * same files after an import.
 */
function buildMetadata() {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    layers: state.layers.map((layer, index) => ({
      id: layer.name.trim() || `layer_${index + 1}`,
      order: index,
      avatarFolder: layer.avatarFiles[0]?.path.split("/").slice(0, -1).join("/") || "",
      pixelFolder: layer.pixelFiles[0]?.path.split("/").slice(0, -1).join("/") || "",
      links: getLayerAvatarEntries(layer).map((avatarEntry) => {
        const pixelId = layer.links[avatarEntry.variantId] || "";
        const pixelEntry = layer.pixelFiles.find((entry) => entry.variantId === pixelId);
        const importedDetail = layer.importedLinkDetails[avatarEntry.variantId] || {};

        return {
          avatarVariant: avatarEntry.variantId,
          avatarFile: avatarEntry.path,
          pixelVariant: pixelEntry?.variantId || pixelId || "",
          pixelFile: pixelEntry?.path || importedDetail.pixelFile || ""
        };
      })
    }))
  };
}

/**
 * Return the currently selected real image pair for the stacked preview panes.
 * Imported placeholders cannot be rendered until the user selects the folders
 * again, because browsers do not grant file access from JSON paths.
 */
function selectedLayerEntries(layer) {
  const avatarEntry = layer.avatarFiles.find((entry) => entry.variantId === layer.selectedAvatar);
  const pixelId = avatarEntry ? layer.links[avatarEntry.variantId] : "";
  const pixelEntry = layer.pixelFiles.find((entry) => entry.variantId === pixelId);
  return { avatarEntry, pixelEntry };
}

/**
 * Populate a select element with image variants. If a JSON import references a
 * variant that is not in the currently selected folder, keep that value visible
 * as an "from JSON" option instead of silently dropping it.
 */
function renderOptions(select, files, selectedValue, emptyLabel) {
  select.innerHTML = "";

  const emptyOption = document.createElement("option");
  emptyOption.value = "";
  emptyOption.textContent = emptyLabel;
  select.append(emptyOption);

  files.forEach((entry) => {
    const option = document.createElement("option");
    option.value = entry.variantId;
    option.textContent = entry.variantId;
    select.append(option);
  });

  if (selectedValue && !files.some((entry) => entry.variantId === selectedValue)) {
    const importedOption = document.createElement("option");
    importedOption.value = selectedValue;
    importedOption.textContent = `${selectedValue} (from JSON)`;
    select.append(importedOption);
  }

  select.value = selectedValue && Array.from(select.options).some((option) => option.value === selectedValue)
    ? selectedValue
    : "";
}

function createSearchableSelect(files, selectedValue, emptyLabel, onChange) {
  const wrapper = document.createElement("div");
  const input = document.createElement("input");
  const list = document.createElement("datalist");
  const listId = `variants-${crypto.randomUUID()}`;

  wrapper.className = "searchable-select";
  input.type = "search";
  input.placeholder = emptyLabel;
  input.value = selectedValue;
  input.setAttribute("list", listId);
  input.setAttribute("autocomplete", "off");
  list.id = listId;

  files.forEach((entry) => {
    const option = document.createElement("option");
    option.value = entry.variantId;
    list.append(option);
  });

  if (selectedValue && !files.some((entry) => entry.variantId === selectedValue)) {
    const option = document.createElement("option");
    option.value = selectedValue;
    option.label = "From JSON";
    list.append(option);
  }

  const commit = () => {
    const value = input.value.trim();
    if (value === "" || files.some((entry) => entry.variantId === value) || value === selectedValue) {
      onChange(value);
    } else {
      input.value = selectedValue;
    }
  };
  input.addEventListener("change", commit);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      input.blur();
    }
  });

  wrapper.append(input, list);
  return wrapper;
}

/**
 * Build the hover card shown for each mapping row. It displays the large-avatar
 * image and pixel-character image side by side when real files are available.
 */
function createHoverPreview(avatarEntry, pixelEntry) {
  const preview = document.createElement("div");
  preview.className = "hover-preview";

  [
    { label: "Avatar", entry: avatarEntry, pixelated: false },
    { label: "Pixel", entry: pixelEntry, pixelated: true }
  ].forEach(({ label, entry, pixelated }) => {
    const figure = document.createElement("figure");
    const img = document.createElement("img");
    const caption = document.createElement("figcaption");

    if (entry?.previewUrl) {
      img.src = entry.previewUrl;
      img.alt = `${label}: ${entry.variantId}`;
      if (pixelated) {
        img.style.imageRendering = "pixelated";
      }
    } else {
      img.alt = `${label}: no image file loaded`;
    }

    caption.textContent = entry?.variantId || `${label}: not linked`;
    figure.append(img, caption);
    preview.append(figure);
  });

  return preview;
}

function createRowPreview(layer, avatarEntry, pixelEntry) {
  const wrapper = document.createElement("button");
  wrapper.type = "button";
  wrapper.className = "row-preview";
  wrapper.title = "Use this variant in the main preview";
  wrapper.setAttribute("aria-label", `Preview ${avatarEntry.variantId}`);
  wrapper.setAttribute("aria-pressed", String(layer.selectedAvatar === avatarEntry.variantId));

  [avatarEntry, pixelEntry].forEach((entry, index) => {
    const img = document.createElement("img");
    if (entry?.previewUrl) {
      img.src = entry.previewUrl;
      img.alt = entry.variantId;
    } else {
      img.alt = index ? "No linked pixel image" : "Avatar image not loaded";
    }
    if (index) img.className = "pixel-thumb";
    wrapper.append(img);
  });

  wrapper.append(createHoverPreview(avatarEntry, pixelEntry));
  wrapper.addEventListener("click", () => {
    layer.selectedAvatar = avatarEntry.variantId;
    renderPreviews();
    updateSelectedRows();
  });
  return wrapper;
}

function updateSelectedRows() {
  elements.layers.querySelectorAll(".match-row").forEach((row) => {
    const layer = state.layers.find((entry) => entry.id === row.dataset.layerId);
    const selected = layer?.selectedAvatar === row.dataset.avatarVariant;
    row.classList.toggle("is-selected", selected);
    row.querySelector(".row-preview")?.setAttribute("aria-pressed", String(selected));
  });
}

/**
 * Create the per-row pixel selector. This is the important mapping control:
 * every avatar variant row writes to layer.links[avatarVariant].
 */
function createPixelSelect(layer, avatarEntry) {
  const selectedValue = layer.links[avatarEntry.variantId] || "";
  return createSearchableSelect(layer.pixelFiles, selectedValue, "Search pixel variant", (value) => {
    layer.links[avatarEntry.variantId] = value;
    renderPreservingScroll();
  });
}

/**
 * Render the stacked visual previews. The ordering of state.layers is the layer
 * order in the final composition.
 */
function renderPreviews() {
  elements.avatarPreview.innerHTML = "";
  elements.pixelPreview.innerHTML = "";

  state.layers.forEach((layer) => {
    const { avatarEntry, pixelEntry } = selectedLayerEntries(layer);

    if (avatarEntry) {
      const img = document.createElement("img");
      img.src = avatarEntry.previewUrl;
      img.alt = `${layer.name} Avatar`;
      elements.avatarPreview.append(img);
    }

    if (pixelEntry) {
      const img = document.createElement("img");
      img.src = pixelEntry.previewUrl;
      img.alt = `${layer.name} Pixel`;
      elements.pixelPreview.append(img);
    }
  });
}

/**
 * Refresh the JSON preview and enable/disable actions depending on whether the
 * editor currently has either real files or imported metadata.
 */
function renderJson() {
  const metadata = buildMetadata();
  const text = JSON.stringify(metadata, null, 2);
  elements.jsonOutput.textContent = text;

  const hasData = state.layers.some((layer) => (
    layer.avatarFiles.length ||
    layer.pixelFiles.length ||
    layer.importedAvatarVariants.length ||
    Object.keys(layer.links).length
  ));
  const hasFiles = state.layers.some((layer) => layer.avatarFiles.length || layer.pixelFiles.length);
  elements.downloadJson.disabled = !hasData;
  elements.copyJson.disabled = !hasData;
  elements.randomize.disabled = !hasFiles;
  elements.resetLinks.disabled = !hasData;
}

/**
 * Render all editable layer cards. The app currently re-renders the layer list
 * after each edit. That is simple and reliable for this scale, and the selected
 * files remain in state even though file input controls themselves cannot keep
 * their displayed value after a re-render.
 */
function renderLayers() {
  elements.layers.innerHTML = "";

  state.layers.forEach((layer) => {
    const fragment = elements.template.content.cloneNode(true);
    const row = fragment.querySelector(".layer-row");
    const nameInput = fragment.querySelector(".layer-name");
    const avatarInput = fragment.querySelector(".avatar-folder");
    const pixelInput = fragment.querySelector(".pixel-folder");
    const avatarChoice = fragment.querySelector(".avatar-choice");
    const matches = fragment.querySelector(".matches");
    const remove = fragment.querySelector(".remove-layer");

    row.dataset.layerId = layer.id;
    nameInput.value = layer.name;
    remove.disabled = state.layers.length === 1;

    const avatarSearch = createSearchableSelect(
      layer.avatarFiles,
      layer.selectedAvatar,
      "Search avatar variant",
      (value) => {
        layer.selectedAvatar = value;
        renderPreservingScroll();
      }
    );
    avatarChoice.replaceWith(avatarSearch);

    getLayerAvatarEntries(layer).forEach((avatarEntry) => {
      const pixelId = layer.links[avatarEntry.variantId] || "";
      const pixelEntry = layer.pixelFiles.find((entry) => entry.variantId === pixelId);
      const match = document.createElement("div");
      const avatarLabel = document.createElement("span");
      const avatarCell = document.createElement("div");
      const pixelCell = document.createElement("div");

      match.className = "match-row";
      match.dataset.layerId = layer.id;
      match.dataset.avatarVariant = avatarEntry.variantId;
      match.classList.toggle("is-selected", layer.selectedAvatar === avatarEntry.variantId);
      avatarCell.className = "thumb-target";
      pixelCell.className = "thumb-target";
      avatarLabel.title = avatarEntry.path;
      avatarLabel.textContent = avatarEntry.variantId;
      pixelCell.append(createPixelSelect(layer, avatarEntry));
      avatarCell.append(avatarLabel);
      match.append(avatarCell, pixelCell, createRowPreview(layer, avatarEntry, pixelEntry));
      matches.append(match);
    });

    if (!layer.avatarFiles.length && !layer.pixelFiles.length) {
      matches.textContent = "No files loaded yet.";
      matches.classList.add("hint");
    }

    nameInput.addEventListener("input", () => {
      layer.name = nameInput.value;
      renderJson();
      renderPreviews();
    });

    avatarInput.addEventListener("change", () => {
      revokeUrls(layer.avatarFiles);
      const previousSelectedAvatar = layer.selectedAvatar;
      layer.avatarFiles = withPreviewUrls(getImageFiles(avatarInput.files));
      syncImportedAvatarFiles(layer);
      layer.selectedAvatar = layer.avatarFiles.some((entry) => entry.variantId === previousSelectedAvatar)
        ? previousSelectedAvatar
        : layer.avatarFiles[0]?.variantId || "";
      layer.importedAvatarVariants = [];
      autoLinkLayer(layer);
      render();
    });

    pixelInput.addEventListener("change", () => {
      revokeUrls(layer.pixelFiles);
      layer.pixelFiles = withPreviewUrls(getImageFiles(pixelInput.files));
      syncImportedPixelFiles(layer);
      autoLinkLayer(layer);
      render();
    });

    remove.addEventListener("click", () => {
      revokeUrls(layer.avatarFiles);
      revokeUrls(layer.pixelFiles);
      state.layers = state.layers.filter((item) => item.id !== layer.id);
      render();
    });

    elements.layers.append(fragment);
  });
}

/**
 * Render all derived UI from current state. This keeps updates predictable:
 * state changes first, then the DOM is rebuilt from that state.
 */
function render() {
  renderLayers();
  renderPreviews();
  renderJson();
}

function renderPreservingScroll() {
  const pageX = window.scrollX;
  const pageY = window.scrollY;
  const layerScroll = new Map(
    Array.from(elements.layers.querySelectorAll(".layer-row"), (row) => [
      row.dataset.layerId,
      row.scrollTop
    ])
  );

  render();

  elements.layers.querySelectorAll(".layer-row").forEach((row) => {
    row.scrollTop = layerScroll.get(row.dataset.layerId) || 0;
  });
  window.scrollTo(pageX, pageY);
}

/**
 * Add a new logical layer, for example "accessory" or "eyes".
 */
function addLayer(name = `layer_${state.layers.length + 1}`) {
  state.layers.push(createLayer(name));
  render();
}

/**
 * Download the current metadata JSON. The image files themselves are not
 * embedded; the browser would make that expensive and unnecessary for metadata.
 */
function downloadJson() {
  const blob = new Blob([JSON.stringify(buildMetadata(), null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "avatar-metadata.json";
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Copy the same JSON document to the clipboard for quick inspection or pasting
 * into another tool.
 */
async function copyJson() {
  await navigator.clipboard.writeText(JSON.stringify(buildMetadata(), null, 2));
}

/**
 * Support both the current array-based links format and a simple object mapping
 * format, so older experiments can still be imported.
 */
function linksFromMetadata(layerMetadata) {
  if (Array.isArray(layerMetadata.links)) {
    return Object.fromEntries(
      layerMetadata.links
        .filter((link) => link && typeof link.avatarVariant === "string")
        .map((link) => [link.avatarVariant, typeof link.pixelVariant === "string" ? link.pixelVariant : ""])
    );
  }

  if (layerMetadata.links && typeof layerMetadata.links === "object") {
    return { ...layerMetadata.links };
  }

  return {};
}

/**
 * Convert imported links into placeholder avatar rows. These rows are editable
 * immediately after JSON import, even before image folders are selected again.
 */
function importedAvatarVariantsFromMetadata(layerMetadata) {
  if (!Array.isArray(layerMetadata.links)) {
    return Object.keys(linksFromMetadata(layerMetadata)).map((variantId) => ({
      name: variantId,
      path: "",
      variantId,
      previewUrl: ""
    }));
  }

  return layerMetadata.links
    .filter((link) => link && typeof link.avatarVariant === "string")
    .map((link) => ({
      name: link.avatarVariant,
      path: typeof link.avatarFile === "string" ? link.avatarFile : "",
      variantId: link.avatarVariant,
      previewUrl: ""
    }));
}

/**
 * Keep path details from imported links. They are used later to reconnect real
 * image files when the user selects the folders again.
 */
function importedLinkDetailsFromMetadata(layerMetadata) {
  if (!Array.isArray(layerMetadata.links)) {
    return {};
  }

  return Object.fromEntries(
    layerMetadata.links
      .filter((link) => link && typeof link.avatarVariant === "string")
      .map((link) => [link.avatarVariant, { pixelFile: typeof link.pixelFile === "string" ? link.pixelFile : "" }])
  );
}

/**
 * Replace the current editor state with an imported metadata document.
 *
 * Important browser limitation: this cannot reopen local image paths stored in
 * JSON. The user must choose the folders again; syncImportedAvatarFiles and
 * syncImportedPixelFiles then reconnect the selected files.
 */
function importMetadata(metadata) {
  if (!metadata || !Array.isArray(metadata.layers)) {
    throw new Error("The JSON file does not contain a layers list.");
  }

  state.layers.forEach((layer) => {
    revokeUrls(layer.avatarFiles);
    revokeUrls(layer.pixelFiles);
  });

  state.layers = metadata.layers.map((layerMetadata, index) => ({
    ...createLayer(layerMetadata.id || `layer_${index + 1}`),
    links: linksFromMetadata(layerMetadata),
    importedAvatarVariants: importedAvatarVariantsFromMetadata(layerMetadata),
    importedLinkDetails: importedLinkDetailsFromMetadata(layerMetadata)
  }));

  if (!state.layers.length) {
    state.layers = [createLayer("body")];
  }

  render();
}

/**
 * Read and parse the selected JSON file. The input value is cleared afterwards
 * so the same file can be selected again if the user wants to retry.
 */
async function handleJsonImport(event) {
  const file = event.target.files?.[0];
  if (!file) {
    return;
  }

  try {
    const text = await file.text();
    importMetadata(JSON.parse(text));
  } catch (error) {
    alert(`JSON could not be loaded: ${error.message}`);
  } finally {
    event.target.value = "";
  }
}

/**
 * Pick one random avatar variant per layer. Pixel variants follow through the
 * current mapping, which is exactly what the generated metadata is meant to do.
 */
function randomizePreview() {
  state.layers.forEach((layer) => {
    if (layer.avatarFiles.length) {
      const index = Math.floor(Math.random() * layer.avatarFiles.length);
      layer.selectedAvatar = layer.avatarFiles[index].variantId;
    }
  });
  render();
}

/**
 * Rebuild all mappings using filename matching. This intentionally overwrites
 * manual choices, so the button is named Auto-link rather than Save.
 */
function resetLinks() {
  state.layers.forEach((layer) => autoLinkLayer(layer, true));
  render();
}

/**
 * Wire static controls once, then create the starter layers.
 */
elements.addLayer.addEventListener("click", () => addLayer());
elements.importJson.addEventListener("change", handleJsonImport);
elements.downloadJson.addEventListener("click", downloadJson);
elements.copyJson.addEventListener("click", copyJson);
elements.randomize.addEventListener("click", randomizePreview);
elements.resetLinks.addEventListener("click", resetLinks);

DEFAULT_LAYERS.forEach(addLayer);
