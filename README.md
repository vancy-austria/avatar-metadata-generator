# Avatar Metadata Generator

A small static web app for creating JSON metadata that links large avatar layer variants to matching pixel-character layer variants.

The app is designed for workflows where both characters use the same logical layers, such as `body`, `hair`, and `clothes`, but individual variants do not always share the same file name or index. For example:

```text
body1 -> pixelBody2
body2 -> pixelBody3
hair_blonde -> pixelHair_01
```

## Start The App

No installation is required.

Open `index.html` in a browser.

The app is fully client-side. It does not upload your images anywhere.

## Basic Workflow

1. Open `index.html`.
2. For each layer, choose the avatar folder and the pixel-character folder.
3. Review the automatically generated links in the mapping rows.
4. Change any pixel dropdown where the automatic link is wrong.
5. Use the avatar variant dropdown to preview a specific combination.
6. Hover over a mapping row to see the avatar and pixel image for that row.
7. Click `Download JSON` to export `avatar-metadata.json`.

## Loading Existing JSON

Use `Load JSON` to import a previously exported metadata file.

Browsers do not allow a local web page to reopen image files from paths stored in JSON. Because of that, importing JSON restores the layer names and avatar-to-pixel links, but it cannot immediately display the images.

To restore image previews after importing:

1. Click `Load JSON`.
2. Choose the exported JSON file.
3. Select the avatar and pixel folders again for each layer.
4. The app reconnects the selected files to the imported links using variant IDs and saved relative paths.

## Folder And File Expectations

Use one folder per logical layer and per character type:

```text
Avatar/
  body/
    body1.png
    body2.png
  hair/
    blonde.png
    black.png

Pixel/
  body/
    pixelBody2.png
    pixelBody3.png
  hair/
    pixelHair_01.png
    pixelHair_02.png
```

Supported image formats:

- PNG
- JPG / JPEG
- WebP

The app uses the file name without extension as the variant ID. For example, `body1.png` becomes `body1`.

## Auto-linking

`Auto-link` tries to match avatar and pixel files by normalized file name.

The normalization ignores case, spaces, underscores, and hyphens. For example, these names are considered similar:

```text
hair_blonde.png
hair-blonde.webp
hair blonde.png
```

If no matching pixel file is found, the app falls back to the first available pixel variant. You can always override the result manually in the row dropdown.

## JSON Format

The exported file looks like this:

```json
{
  "version": 1,
  "generatedAt": "2026-06-24T12:00:00.000Z",
  "layers": [
    {
      "id": "body",
      "order": 0,
      "avatarFolder": "body",
      "pixelFolder": "pixelBody",
      "links": [
        {
          "avatarVariant": "body1",
          "avatarFile": "body/body1.png",
          "pixelVariant": "pixelBody2",
          "pixelFile": "pixelBody/pixelBody2.png"
        }
      ]
    }
  ]
}
```

Field meaning:

- `version`: Metadata schema version.
- `generatedAt`: Export time in ISO format.
- `layers`: Ordered list of logical layers.
- `id`: Layer name, for example `body` or `hair`.
- `order`: Layer order used for preview stacking.
- `avatarFolder`: Relative folder path from the selected avatar folder input.
- `pixelFolder`: Relative folder path from the selected pixel folder input.
- `links`: Per-variant mapping list.
- `avatarVariant`: Avatar file name without extension.
- `avatarFile`: Relative avatar file path.
- `pixelVariant`: Linked pixel file name without extension.
- `pixelFile`: Relative pixel file path.

## Project Files

- `index.html`: Static HTML structure and templates.
- `styles.css`: Layout, preview, hover card, and responsive styling.
- `app.js`: State management, folder loading, mapping logic, JSON import/export, and rendering.

## Notes

- Local image files are only available during the current browser session.
- If you refresh the page, select the folders again.
- Imported JSON can restore mappings immediately, but images appear only after the folders are selected again.
