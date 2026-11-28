const express = require("express");
const Database = require("better-sqlite3");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cors = require("cors");
const app = express();
app.use(cors());
// ==================================
// API Security
// ==================================

app.use(helmet());

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Too many requests. Please try again later."
  }
});

app.use("/api", apiLimiter);

// ==================================
// JSON Body Parser
// ==================================

app.use(express.json({ limit: "2mb" }));

// ==================================
// Database
// ==================================
const db = new Database("inscriptions.db");

db.exec(`
  CREATE TABLE IF NOT EXISTS inscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    language TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS dictionary (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ancient_text TEXT NOT NULL UNIQUE,
    arabic_meaning TEXT NOT NULL,
    english_meaning TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS lexicon (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    script TEXT NOT NULL CHECK (
      script IN (
        'Hieroglyphic',
        'Hieratic',
        'Demotic',
        'Coptic'
      )
    ),
    written_form TEXT NOT NULL,
    transliteration TEXT,
    arabic_meaning TEXT NOT NULL,
    english_meaning TEXT NOT NULL,
    source TEXT NOT NULL,
    notes TEXT,
    UNIQUE(script, written_form)
  );
`);

const supportedScripts = [
  "Hieroglyphic",
  "Hieratic",
  "Demotic",
  "Coptic"
];

const supportedLanguages = [
  "Ancient Egyptian",
  "Arabic",
  "English"
];
// Add timestamps to lexicon table safely
const lexiconColumns = db.prepare("PRAGMA table_info(lexicon)").all();

const hasCreatedAt = lexiconColumns.some(
  (column) => column.name === "created_at"
);

const hasUpdatedAt = lexiconColumns.some(
  (column) => column.name === "updated_at"
);

if (!hasCreatedAt) {
  db.exec("ALTER TABLE lexicon ADD COLUMN created_at TEXT");
}

if (!hasUpdatedAt) {
  db.exec("ALTER TABLE lexicon ADD COLUMN updated_at TEXT");
}

// Fill timestamps for existing entries
db.exec(`
  UPDATE lexicon
  SET
    created_at = COALESCE(created_at, datetime('now')),
    updated_at = COALESCE(updated_at, created_at, datetime('now'))
  WHERE created_at IS NULL OR updated_at IS NULL
`);
// ==================================
// Lexicon Search Optimization
// ==================================

const searchColumns = db.prepare(
  "PRAGMA table_info(lexicon)"
).all();

const searchColumnNames = searchColumns.map(
  column => column.name
);

const columnsToAdd = [
  "written_form_search",
  "transliteration_search",
  "arabic_meaning_search",
  "english_meaning_search"
];

for (const column of columnsToAdd) {
  if (!searchColumnNames.includes(column)) {
    db.exec(`
      ALTER TABLE lexicon
      ADD COLUMN ${column} TEXT
    `);
  }
}
// ==================================
// Fill Normalized Search Columns
// ==================================

const lexiconEntries = db.prepare(`
  SELECT
    id,
    written_form,
    transliteration,
    arabic_meaning,
    english_meaning
  FROM lexicon
`).all();

const updateSearchColumns = db.prepare(`
  UPDATE lexicon
  SET
    written_form_search = ?,
    transliteration_search = ?,
    arabic_meaning_search = ?,
    english_meaning_search = ?
  WHERE id = ?
`);

const updateAllSearchColumns = db.transaction(() => {
  for (const entry of lexiconEntries) {
    updateSearchColumns.run(
      normalizeSearchText(entry.written_form),
      normalizeSearchText(entry.transliteration || ""),
      normalizeSearchText(entry.arabic_meaning),
      normalizeSearchText(entry.english_meaning),
      entry.id
    );
  }
});

updateAllSearchColumns();
// ==================================
// Lexicon Database Indexes
// ==================================

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_lexicon_script
  ON lexicon(script);

  CREATE INDEX IF NOT EXISTS idx_lexicon_written_form
  ON lexicon(written_form);
`);
// ==================================
// Search Normalization
// ==================================

function normalizeSearchText(value) {
  return value
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ==================================
// Search Relevance Ranking
// ==================================

function getSearchScore(entry, query) {
  const fields = [
    { value: entry.written_form, priority: 1 },
    { value: entry.transliteration, priority: 2 },
    { value: entry.arabic_meaning, priority: 3 },
    { value: entry.english_meaning, priority: 4 }
  ];

  let bestScore = 0;

  for (const field of fields) {
    if (!field.value) continue;

    const value = normalizeSearchText(field.value);
    let score = 0;

    if (value === query) {
      score = 1000;
    } else if (value.startsWith(query)) {
      score = 700;
    } else if (value.includes(query)) {
      score = 400;
    }

    score -= field.priority * 10;

    if (score > bestScore) {
      bestScore = score;
    }
  }

  return bestScore;
}

// ==================================
// Home
// ==================================

app.get("/", (req, res) => {
  res.json({
    message: "Ain Horus - Ancient Languages Translator API",
    status: "running",
    features: [
      "Inscriptions management",
      "Dictionary management",
      "Single translation",
      "Multiple symbols translation",
      "Scientific lexicon",
      "Lexicon-based translation",
      "Mixed text translation",
      "Lexicon editing and deletion",
      "Lexicon statistics",
      "Four historical writing systems",
      "Improved flexible lexicon search",
      "Search relevance ranking",
      "Lexicon pagination",
      "Search results pagination"
    ]
  });
});

// ==================================
// Inscriptions APIs
// ==================================

app.get("/api/inscriptions/search", (req, res) => {
  const q = req.query.q;

if (
  typeof q !== "string" ||
  !q.trim() ||
  q.length > 200
) {
  return res.status(400).json({
    success: false,
    message: "Search query must be between 1 and 200 characters"
  });
}

  const searchTerm = `%${q.trim()}%`;

  const inscriptions = db.prepare(`
    SELECT * FROM inscriptions
    WHERE text LIKE ? OR language LIKE ?
    ORDER BY id
  `).all(searchTerm, searchTerm);

  res.json({
    query: q.trim(),
    count: inscriptions.length,
    data: inscriptions
  });
});

app.get("/api/inscriptions", (req, res) => {
  const inscriptions = db.prepare(`
    SELECT * FROM inscriptions ORDER BY id
  `).all();

  res.json({
    message: "Inscriptions endpoint works",
    data: inscriptions
  });
});

app.get("/api/inscriptions/all", (req, res) => {
  const inscriptions = db.prepare(`
    SELECT * FROM inscriptions ORDER BY id
  `).all();

  res.json(inscriptions);
});

app.get("/api/inscriptions/:id", (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({
      error: "Invalid inscription ID"
    });
  }

  const inscription = db.prepare(`
    SELECT * FROM inscriptions WHERE id = ?
  `).get(id);

  if (!inscription) {
    return res.status(404).json({
      error: "Inscription not found"
    });
  }

  res.json(inscription);
});
// ==================================
// Add New Inscription
// ==================================

app.post("/api/inscriptions", (req, res) => {
  try {
    const { text, language } = req.body || {};

    if (
      typeof text !== "string" ||
      !text.trim() ||
      typeof language !== "string" ||
      !language.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Text and language are required"
      });
    }

    const result = db.prepare(`
      INSERT INTO inscriptions (text, language)
      VALUES (?, ?)
    `).run(text.trim(), language.trim());

    const inscription = db.prepare(`
      SELECT * FROM inscriptions
      WHERE id = ?
    `).get(result.lastInsertRowid);

    return res.status(201).json({
      success: true,
      message: "Inscription added successfully",
      inscription
    });

  } catch (error) {
    console.error("Add Inscription Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to add inscription"
    });
  }
});


// ==================================
// Update Inscription By ID
// ==================================

app.put("/api/inscriptions/:id", (req, res) => {
  try {
    const id = Number(req.params.id);
    const { text, language } = req.body || {};

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid inscription ID"
      });
    }

    if (
      typeof text !== "string" ||
      !text.trim() ||
      typeof language !== "string" ||
      !language.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Text and language are required"
      });
    }

    const result = db.prepare(`
      UPDATE inscriptions
      SET text = ?, language = ?
      WHERE id = ?
    `).run(text.trim(), language.trim(), id);

    if (result.changes === 0) {
      return res.status(404).json({
        success: false,
        message: "Inscription not found"
      });
    }

    const inscription = db.prepare(`
      SELECT * FROM inscriptions
      WHERE id = ?
    `).get(id);

    return res.json({
      success: true,
      message: "Inscription updated successfully",
      inscription
    });

  } catch (error) {
    console.error("Update Inscription Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update inscription"
    });
  }
});
app.delete("/api/inscriptions/:id", (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({
      error: "Invalid inscription ID"
    });
  }

  const result = db.prepare(`
    DELETE FROM inscriptions WHERE id = ?
  `).run(id);

  if (result.changes === 0) {
    return res.status(404).json({
      error: "Inscription not found"
    });
  }

  res.json({
    message: "Inscription deleted successfully",
    id
  });
});

// ==================================
// Get Dictionary Entry By ID
// ==================================
app.post("/api/dictionary", (req, res) => {
  try {
    const {
      ancient_text,
      arabic_meaning,
      english_meaning
    } = req.body || {};

    if (
      typeof ancient_text !== "string" ||
      !ancient_text.trim() ||
      ancient_text.length > 500 ||
      typeof arabic_meaning !== "string" ||
      !arabic_meaning.trim() ||
      arabic_meaning.length > 2000 ||
      typeof english_meaning !== "string" ||
      !english_meaning.trim() ||
      english_meaning.length > 2000
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid dictionary data. Check required fields and maximum lengths."
      });
    }

    const result = db.prepare(`
      INSERT INTO dictionary (
        ancient_text,
        arabic_meaning,
        english_meaning
      )
      VALUES (?, ?, ?)
    `).run(
      ancient_text.trim(),
      arabic_meaning.trim(),
      english_meaning.trim()
    );

    const entry = db.prepare(`
      SELECT * FROM dictionary
      WHERE id = ?
    `).get(result.lastInsertRowid);

    return res.status(201).json({
      success: true,
      message: "Dictionary entry added successfully",
      entry
    });

  } catch (error) {
    console.error("Dictionary POST Error:", error);

    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({
        success: false,
        message: "This ancient symbol already exists"
      });
    }

    return res.status(500).json({
      success: false,
      message: "Database error"
    });
  }
});
app.get("/api/dictionary/:id", (req, res) => {
  const id = Number(req.params.id);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      success: false,
      message: "Invalid dictionary ID"
    });
  }

  const entry = db.prepare(`
    SELECT * FROM dictionary
    WHERE id = ?
  `).get(id);

  if (!entry) {
    return res.status(404).json({
      success: false,
      message: "Dictionary entry not found"
    });
  }

  res.json({
    success: true,
    data: entry
  });
});
app.put("/api/dictionary/:id", (req, res) => {
  try {
    const id = Number(req.params.id);

    const {
      ancient_text,
      arabic_meaning,
      english_meaning
    } = req.body || {};

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid dictionary ID"
      });
    }

    if (
      typeof ancient_text !== "string" ||
      !ancient_text.trim() ||
      ancient_text.length > 500 ||
      typeof arabic_meaning !== "string" ||
      !arabic_meaning.trim() ||
      arabic_meaning.length > 2000 ||
      typeof english_meaning !== "string" ||
      !english_meaning.trim() ||
      english_meaning.length > 2000
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid dictionary data. Check required fields and maximum lengths."
      });
    }

    const result = db.prepare(`
      UPDATE dictionary
      SET ancient_text = ?,
          arabic_meaning = ?,
          english_meaning = ?
      WHERE id = ?
    `).run(
      ancient_text.trim(),
      arabic_meaning.trim(),
      english_meaning.trim(),
      id
    );

    if (result.changes === 0) {
      return res.status(404).json({
        success: false,
        message: "Dictionary entry not found"
      });
    }

    const entry = db.prepare(`
      SELECT * FROM dictionary
      WHERE id = ?
    `).get(id);

    return res.json({
      success: true,
      message: "Dictionary entry updated successfully",
      entry
    });

  } catch (error) {
    console.error("Dictionary PUT Error:", error);

    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({
        success: false,
        message: "This ancient symbol already exists"
      });
    }

    return res.status(500).json({
      success: false,
      message: "Database error"
    });
  }
});
// ==================================
// Single Translation API
// ==================================
app.post("/api/translate", (req, res) => {
  try {
    const { text, from, to } = req.body || {};

    // Validate translation data
    if (
      typeof text !== "string" ||
      !text.trim() ||
      text.trim().length > 500 ||
      typeof from !== "string" ||
      !from.trim() ||
      typeof to !== "string" ||
      !to.trim()
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid translation data. Check required fields and maximum text length of 500 characters."
      });
    }

    // Validate supported languages
    if (
      !supportedLanguages.includes(from) ||
      !supportedLanguages.includes(to)
    ) {
      return res.status(400).json({
        success: false,
        error: "Unsupported language",
        supportedLanguages
      });
    }

    const inputText = text.trim();

    // Same language
    if (from === to) {
      return res.json({
        success: true,
        originalText: inputText,
        translatedText: inputText,
        from,
        to
      });
    }

    let entry = null;

    // Search dictionary
    if (from === "Ancient Egyptian") {
      entry = db.prepare(`
        SELECT * FROM dictionary
        WHERE ancient_text = ?
      `).get(inputText);

    } else if (from === "Arabic") {
      entry = db.prepare(`
        SELECT * FROM dictionary
        WHERE arabic_meaning = ?
      `).get(inputText);

    } else {
      entry = db.prepare(`
        SELECT * FROM dictionary
        WHERE english_meaning = ?
      `).get(inputText);
    }

    // Translation not found
    if (!entry) {
      return res.status(404).json({
        success: false,
        message: "Translation not found in dictionary",
        originalText: inputText,
        from,
        to
      });
    }

    let translatedText;

    if (to === "Ancient Egyptian") {
      translatedText = entry.ancient_text;
    } else if (to === "Arabic") {
      translatedText = entry.arabic_meaning;
    } else {
      translatedText = entry.english_meaning;
    }

    return res.json({
      success: true,
      originalText: inputText,
      translatedText,
      from,
      to,
      note: "Dictionary-based demonstration translation"
    });

  } catch (error) {
    console.error("Translation Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});
// ==================================
// Multiple Symbols Translation API
// ==================================
app.post("/api/translate/multiple", (req, res) => {
  try {
    const { symbols, from, to } = req.body || {};

    // Validate symbols array
    if (!Array.isArray(symbols) || symbols.length === 0) {
      return res.status(400).json({
        success: false,
        message: "symbols must be a non-empty array"
      });
    }

    // Validate symbols content
    if (
      symbols.length > 500 ||
      symbols.some(symbol =>
        typeof symbol !== "string" ||
        !symbol.trim() ||
        symbol.trim().length > 500
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide up to 500 non-empty strings, each with a maximum length of 500 characters."
      });
    }

    // Validate languages
    if (
      typeof from !== "string" ||
      typeof to !== "string" ||
      !from.trim() ||
      !to.trim() ||
      !supportedLanguages.includes(from) ||
      !supportedLanguages.includes(to)
    ) {
      return res.status(400).json({
        success: false,
        message: "Unsupported language",
        supportedLanguages
      });
    }

    // Same language
    if (from === to) {
      const results = symbols.map(symbol => ({
        original: symbol.trim(),
        translated: symbol.trim(),
        found: true
      }));

      return res.json({
        success: true,
        from,
        to,
        results,
        translatedText: results
          .map(item => item.translated)
          .join(" ")
      });
    }

    // Prepare database query
    let searchColumn;

    if (from === "Ancient Egyptian") {
      searchColumn = "ancient_text";
    } else if (from === "Arabic") {
      searchColumn = "arabic_meaning";
    } else {
      searchColumn = "english_meaning";
    }

    const findEntry = db.prepare(`
      SELECT * FROM dictionary
      WHERE ${searchColumn} = ?
    `);

    // Translate symbols
    const results = symbols.map(symbol => {
      const input = symbol.trim();
      const entry = findEntry.get(input);

      if (!entry) {
        return {
          original: input,
          translated: null,
          found: false
        };
      }

      let translated;

      if (to === "Ancient Egyptian") {
        translated = entry.ancient_text;
      } else if (to === "Arabic") {
        translated = entry.arabic_meaning;
      } else {
        translated = entry.english_meaning;
      }

      return {
        original: input,
        translated,
        found: true
      };
    });

    const unknownSymbols = results
      .filter(item => !item.found)
      .map(item => item.original);

    return res.json({
      success: true,
      from,
      to,
      totalSymbols: symbols.length,
      translatedCount: results.filter(item => item.found).length,
      unknownCount: unknownSymbols.length,
      results,
      translatedText: results
        .map(item => item.translated || `[Unknown: ${item.original}]`)
        .join(" "),
      unknownSymbols,
      note: "Dictionary-based demonstration translation"
    });

  } catch (error) {
    console.error("Multiple Translation Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});
// ==================================
// Scientific Lexicon APIs
// ==================================

// Add lexicon entry
app.post("/api/lexicon", (req, res) => {
  const {
    script,
    written_form,
    transliteration,
    arabic_meaning,
    english_meaning,
    source,
    notes
  } = req.body || {};

  if (
    typeof script !== "string" ||
    !supportedScripts.includes(script)
  ) {
    return res.status(400).json({
      success: false,
      message: "Unsupported script",
      supportedScripts
    });
  }

  if (
    typeof written_form !== "string" ||
    !written_form.trim() ||
    written_form.length > 500 ||
    typeof arabic_meaning !== "string" ||
    !arabic_meaning.trim() ||
    arabic_meaning.length > 2000 ||
    typeof english_meaning !== "string" ||
    !english_meaning.trim() ||
    english_meaning.length > 2000 ||
    typeof source !== "string" ||
    !source.trim() ||
    source.length > 500
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid required fields or maximum length exceeded"
    });
  }

  if (
    (transliteration != null &&
      (typeof transliteration !== "string" ||
       transliteration.length > 500)) ||
    (notes != null &&
      (typeof notes !== "string" ||
       notes.length > 5000))
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid optional fields or maximum length exceeded"
    });
  }

  try {
    const cleanWrittenForm = written_form.trim();
    const cleanTransliteration =
      typeof transliteration === "string"
        ? transliteration.trim() || null
        : null;
    const cleanArabicMeaning = arabic_meaning.trim();
    const cleanEnglishMeaning = english_meaning.trim();

    const result = db.prepare(`
      INSERT INTO lexicon (
        script,
        written_form,
        transliteration,
        arabic_meaning,
        english_meaning,
        source,
        notes,
        created_at,
        updated_at,
        written_form_search,
        transliteration_search,
        arabic_meaning_search,
        english_meaning_search
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'), ?, ?, ?, ?)
    `).run(
      script,
      cleanWrittenForm,
      cleanTransliteration,
      cleanArabicMeaning,
      cleanEnglishMeaning,
      source.trim(),
      typeof notes === "string" ? notes.trim() || null : null,
      normalizeSearchText(cleanWrittenForm),
      normalizeSearchText(cleanTransliteration || ""),
      normalizeSearchText(cleanArabicMeaning),
      normalizeSearchText(cleanEnglishMeaning)
    );

    const entry = db.prepare(`
      SELECT * FROM lexicon WHERE id = ?
    `).get(result.lastInsertRowid);

    return res.status(201).json({
      success: true,
      message: "Lexicon entry added successfully",
      entry
    });

  } catch (error) {
    console.error("Lexicon POST Error:", error);

    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({
        success: false,
        message: "This entry already exists in this script"
      });
    }

    return res.status(500).json({
      success: false,
      message: "Database error"
    });
  }
});
// ==================================
// Get All Lexicon Entries
// with Pagination, Script Filter and Sorting
// ==================================
app.get("/api/lexicon", (req, res) => {
  try {
    const { script } = req.query;

    if (
      script !== undefined &&
      (
        typeof script !== "string" ||
        !supportedScripts.includes(script)
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Unsupported script",
        supportedScripts
      });
    }

    const sortBy = req.query.sortBy === undefined
      ? "id"
      : req.query.sortBy;

    const order = req.query.order === undefined
      ? "asc"
      : req.query.order;

    const allowedSortFields = [
      "id",
      "written_form"
    ];

    const allowedOrders = [
      "asc",
      "desc"
    ];

    if (
      typeof sortBy !== "string" ||
      !allowedSortFields.includes(sortBy)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid sortBy. Use id or written_form"
      });
    }

    if (
      typeof order !== "string" ||
      !allowedOrders.includes(order)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid order. Use asc or desc"
      });
    }

    const page = req.query.page === undefined
      ? 1
      : Number(req.query.page);

    const requestedLimit = req.query.limit === undefined
      ? 10
      : Number(req.query.limit);

    if (
      !Number.isSafeInteger(page) ||
      !Number.isSafeInteger(requestedLimit) ||
      page < 1 ||
      requestedLimit < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Page and limit must be positive integers"
      });
    }

    const limit = Math.min(requestedLimit, 100);
    const offset = (page - 1) * limit;

    if (!Number.isSafeInteger(offset)) {
      return res.status(400).json({
        success: false,
        message: "Requested page is too large"
      });
    }

    const sortColumn = sortBy === "written_form"
      ? "written_form"
      : "id";

    const sortDirection = order === "desc"
      ? "DESC"
      : "ASC";

    const orderBy = `
      ORDER BY ${sortColumn} ${sortDirection}, id ASC
    `;

    let totalEntries;
    let entries;

    if (script !== undefined) {
      totalEntries = db.prepare(`
        SELECT COUNT(*) AS total
        FROM lexicon
        WHERE script = ?
      `).get(script).total;

      entries = db.prepare(`
        SELECT * FROM lexicon
        WHERE script = ?
        ${orderBy}
        LIMIT ? OFFSET ?
      `).all(script, limit, offset);

    } else {
      totalEntries = db.prepare(`
        SELECT COUNT(*) AS total
        FROM lexicon
      `).get().total;

      entries = db.prepare(`
        SELECT * FROM lexicon
        ${orderBy}
        LIMIT ? OFFSET ?
      `).all(limit, offset);
    }

    const totalPages = Math.ceil(totalEntries / limit);

    return res.json({
      success: true,
      filter: {
        script: script || "All"
      },
      sorting: {
        sortBy,
        order
      },
      pagination: {
        currentPage: page,
        entriesPerPage: limit,
        totalEntries,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1
      },
      count: entries.length,
      data: entries
    });

  } catch (error) {
    console.error("Lexicon GET Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});
// ==================================
// Ranked Scientific Lexicon Search
// with Pagination
// ==================================
app.get("/api/lexicon/search", (req, res) => {
  try {
    const { q, script } = req.query;

    if (
      typeof q !== "string" ||
      !q.trim() ||
      q.length > 500
    ) {
      return res.status(400).json({
        success: false,
        message: "Search query is required and must not exceed 500 characters"
      });
    }

    if (
      script !== undefined &&
      (
        typeof script !== "string" ||
        !supportedScripts.includes(script)
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Unsupported script",
        supportedScripts
      });
    }

    const page = req.query.page === undefined
      ? 1
      : Number(req.query.page);

    const requestedLimit = req.query.limit === undefined
      ? 10
      : Number(req.query.limit);

    if (
      !Number.isSafeInteger(page) ||
      !Number.isSafeInteger(requestedLimit) ||
      page < 1 ||
      requestedLimit < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Page and limit must be positive integers"
      });
    }

    const limit = Math.min(requestedLimit, 100);
    const offset = (page - 1) * limit;

    if (!Number.isSafeInteger(offset)) {
      return res.status(400).json({
        success: false,
        message: "Requested page is too large"
      });
    }

    const searchQuery = normalizeSearchText(q);

    if (!searchQuery) {
      return res.status(400).json({
        success: false,
        message: "Invalid search query"
      });
    }
const searchPattern = `%${searchQuery}%`;

let entries;

if (script !== undefined) {
  entries = db.prepare(`
    SELECT *
    FROM lexicon
    WHERE script = ?
      AND (
        written_form_search LIKE ? OR
        transliteration_search LIKE ? OR
        arabic_meaning_search LIKE ? OR
        english_meaning_search LIKE ?
      )
    ORDER BY id
  `).all(
    script,
    searchPattern,
    searchPattern,
    searchPattern,
    searchPattern
  );
} else {
  entries = db.prepare(`
    SELECT *
    FROM lexicon
    WHERE
      written_form_search LIKE ? OR
      transliteration_search LIKE ? OR
      arabic_meaning_search LIKE ? OR
      english_meaning_search LIKE ?
    ORDER BY id
  `).all(
    searchPattern,
    searchPattern,
    searchPattern,
    searchPattern
  );
}

    const results = entries
      .map(entry => ({
        ...entry,
        searchScore: getSearchScore(entry, searchQuery)
      }))
      .filter(entry => entry.searchScore > 0)
      .sort((a, b) =>
        b.searchScore - a.searchScore || a.id - b.id
      );

    const totalResults = results.length;
    const totalPages = Math.ceil(totalResults / limit);

    const paginatedResults = results.slice(
      offset,
      offset + limit
    );

    return res.json({
      success: true,
      query: q.trim(),
      normalizedQuery: searchQuery,
      pagination: {
        currentPage: page,
        resultsPerPage: limit,
        totalResults,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1
      },
      count: paginatedResults.length,
      data: paginatedResults
    });

  } catch (error) {
    console.error("Lexicon Search Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});
// ==================================
// Scientific Lexicon Statistics
// IMPORTANT: Must be BEFORE /api/lexicon/:id
// ==================================
app.get("/api/lexicon/stats", (req, res) => {
  try {
    const statistics = db.prepare(`
      SELECT script, COUNT(*) AS total
      FROM lexicon
      GROUP BY script
      ORDER BY script
    `).all();

    const totals = supportedScripts.map(script => {
      const item = statistics.find(
        row => row.script === script
      );

      return {
        script,
        total: item ? item.total : 0
      };
    });

    const totalEntries = db.prepare(`
      SELECT COUNT(*) AS total FROM lexicon
    `).get().total;

    return res.json({
      success: true,
      totalEntries,
      scripts: totals
    });

  } catch (error) {
    console.error("Lexicon Stats Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});
// Export Lexicon Backup
app.get("/api/lexicon/backup/export", (req, res) => {
  try {
    const entries = db.prepare(`
      SELECT * FROM lexicon
      ORDER BY id ASC
    `).all();

    const backup = {
      success: true,
      project: "Ain Horus",
      backupDate: new Date().toISOString(),
      totalEntries: entries.length,
      data: entries
    };

    res.setHeader(
      "Content-Disposition",
      'attachment; filename="ain-horus-lexicon-backup.json"'
    );

    res.setHeader(
      "Content-Type",
      "application/json; charset=utf-8"
    );

    return res.send(JSON.stringify(backup, null, 2));

  } catch (error) {
    console.error("Backup Export Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create backup"
    });
  }
});

// ==================================
// Import Lexicon Backup
// ==================================
app.post("/api/lexicon/backup/import", (req, res) => {
  const backup = req.body;

  // Validate backup structure
  if (
    !backup ||
    typeof backup !== "object" ||
    Array.isArray(backup) ||
    !Array.isArray(backup.data)
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid backup file. Expected a data array."
    });
  }

  // Maximum entries limit
  if (backup.data.length > 5000) {
    return res.status(400).json({
      success: false,
      message: "Backup contains too many entries. Maximum is 5000."
    });
  }

  // Validate timestamp
  const isValidTimestamp = (value) => {
    return (
      typeof value === "string" &&
      value.length <= 50 &&
      value.trim() !== "" &&
      Number.isFinite(Date.parse(value))
    );
  };

  try {
    const insertEntry = db.prepare(`
      INSERT INTO lexicon (
        script,
        written_form,
        transliteration,
        arabic_meaning,
        english_meaning,
        source,
        notes,
        created_at,
        updated_at,
        written_form_search,
        transliteration_search,
        arabic_meaning_search,
        english_meaning_search
      )
      VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?
      )
      ON CONFLICT(script, written_form) DO NOTHING
    `);

    let importedCount = 0;
    let duplicateCount = 0;
    let invalidCount = 0;

    const importTransaction = db.transaction((entries) => {
      for (const entry of entries) {

        // Validate entry
        if (
          !entry ||
          typeof entry !== "object" ||
          Array.isArray(entry) ||

          !supportedScripts.includes(entry.script) ||

          typeof entry.written_form !== "string" ||
          !entry.written_form.trim() ||
          entry.written_form.length > 500 ||

          typeof entry.arabic_meaning !== "string" ||
          !entry.arabic_meaning.trim() ||
          entry.arabic_meaning.length > 2000 ||

          typeof entry.english_meaning !== "string" ||
          !entry.english_meaning.trim() ||
          entry.english_meaning.length > 2000 ||

          typeof entry.source !== "string" ||
          !entry.source.trim() ||
          entry.source.length > 500 ||

          (entry.transliteration != null &&
            (
              typeof entry.transliteration !== "string" ||
              entry.transliteration.length > 500
            )) ||

          (entry.notes != null &&
            (
              typeof entry.notes !== "string" ||
              entry.notes.length > 5000
            )) ||

          (entry.created_at != null &&
            !isValidTimestamp(entry.created_at)) ||

          (entry.updated_at != null &&
            !isValidTimestamp(entry.updated_at))
        ) {
          invalidCount++;
          continue;
        }

        // Clean values
        const cleanWrittenForm = entry.written_form.trim();

        const cleanTransliteration =
          typeof entry.transliteration === "string"
            ? entry.transliteration.trim() || null
            : null;

        const cleanArabicMeaning = entry.arabic_meaning.trim();
        const cleanEnglishMeaning = entry.english_meaning.trim();

        const cleanSource = entry.source.trim();

        const cleanNotes =
          typeof entry.notes === "string"
            ? entry.notes.trim() || null
            : null;

        const createdAt =
          entry.created_at || new Date().toISOString();

        const updatedAt =
          entry.updated_at || createdAt;

        // Insert entry with normalized search values
        const result = insertEntry.run(
          entry.script,
          cleanWrittenForm,
          cleanTransliteration,
          cleanArabicMeaning,
          cleanEnglishMeaning,
          cleanSource,
          cleanNotes,
          createdAt,
          updatedAt,

          normalizeSearchText(cleanWrittenForm),
          normalizeSearchText(cleanTransliteration || ""),
          normalizeSearchText(cleanArabicMeaning),
          normalizeSearchText(cleanEnglishMeaning)
        );

        if (result.changes === 1) {
          importedCount++;
        } else {
          duplicateCount++;
        }
      }
    });

    // Execute import safely in a transaction
    importTransaction(backup.data);

    return res.status(200).json({
      success: true,
      message: "Backup import completed",
      totalEntries: backup.data.length,
      importedCount,
      duplicateCount,
      invalidCount
    });

  } catch (error) {
    console.error("Backup Import Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to import backup"
    });
  }
});
// ==================================
// Get Scientific Lexicon Entry By ID
// ==================================

app.get("/api/lexicon/:id", (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid lexicon ID"
      });
    }

    const entry = db.prepare(`
      SELECT * FROM lexicon
      WHERE id = ?
    `).get(id);

    if (!entry) {
      return res.status(404).json({
        success: false,
        message: "Lexicon entry not found"
      });
    }

    return res.json({
      success: true,
      data: entry
    });

  } catch (error) {
    console.error("Lexicon GET by ID Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});
app.put("/api/lexicon/:id", (req, res) => {
  const id = Number(req.params.id);

  const {
    script,
    written_form,
    transliteration,
    arabic_meaning,
    english_meaning,
    source,
    notes
  } = req.body || {};

  // Validate ID
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({
      success: false,
      message: "Invalid lexicon ID"
    });
  }

  // Validate script
  if (
    typeof script !== "string" ||
    !supportedScripts.includes(script)
  ) {
    return res.status(400).json({
      success: false,
      message: "Unsupported script",
      supportedScripts
    });
  }

  // Validate required fields
  if (
    typeof written_form !== "string" ||
    !written_form.trim() ||
    written_form.length > 500 ||

    typeof arabic_meaning !== "string" ||
    !arabic_meaning.trim() ||
    arabic_meaning.length > 2000 ||

    typeof english_meaning !== "string" ||
    !english_meaning.trim() ||
    english_meaning.length > 2000 ||

    typeof source !== "string" ||
    !source.trim() ||
    source.length > 500
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid required fields or maximum length exceeded"
    });
  }

  // Validate optional fields
  if (
    (transliteration !== undefined &&
      transliteration !== null &&
      (typeof transliteration !== "string" ||
        transliteration.length > 500)) ||

    (notes !== undefined &&
      notes !== null &&
      (typeof notes !== "string" ||
        notes.length > 5000))
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid optional fields or maximum length exceeded"
    });
  }

  try {
    // Prepare clean values
    const cleanWrittenForm = written_form.trim();

    const cleanTransliteration =
      typeof transliteration === "string"
        ? transliteration.trim()
        : null;

    const cleanArabicMeaning = arabic_meaning.trim();
    const cleanEnglishMeaning = english_meaning.trim();

    const cleanSource = source.trim();

    const cleanNotes =
      typeof notes === "string"
        ? notes.trim()
        : null;

    // Update entry and normalized search columns
    const result = db.prepare(`
      UPDATE lexicon
      SET
        script = ?,
        written_form = ?,
        transliteration = ?,
        arabic_meaning = ?,
        english_meaning = ?,
        source = ?,
        notes = ?,
        updated_at = datetime('now'),

        written_form_search = ?,
        transliteration_search = ?,
        arabic_meaning_search = ?,
        english_meaning_search = ?

      WHERE id = ?
    `).run(
      script,
      cleanWrittenForm,
      cleanTransliteration,
      cleanArabicMeaning,
      cleanEnglishMeaning,
      cleanSource,
      cleanNotes,

      normalizeSearchText(cleanWrittenForm),
      normalizeSearchText(cleanTransliteration || ""),
      normalizeSearchText(cleanArabicMeaning),
      normalizeSearchText(cleanEnglishMeaning),

      id
    );

    if (result.changes === 0) {
      return res.status(404).json({
        success: false,
        message: "Lexicon entry not found"
      });
    }

    const entry = db.prepare(`
      SELECT * FROM lexicon WHERE id = ?
    `).get(id);

    return res.json({
      success: true,
      message: "Lexicon entry updated successfully",
      entry
    });

  } catch (error) {
    console.error("Lexicon PUT Error:", error);

    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({
        success: false,
        message: "This entry already exists in this script"
      });
    }

    return res.status(500).json({
      success: false,
      message: "Database error"
    });
  }
});
// ==================================
// Bulk Delete Scientific Lexicon Entries
// ==================================
app.delete("/api/lexicon/bulk", (req, res) => {
  try {
    const { ids } = req.body || {};

    if (
      !Array.isArray(ids) ||
      ids.length === 0 ||
      ids.length > 500 ||
      ids.some(id =>
        !Number.isSafeInteger(id) || id <= 0
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Provide an array of up to 500 positive integer IDs"
      });
    }

    const uniqueIds = [...new Set(ids)];

    const placeholders = uniqueIds.map(() => "?").join(", ");

    const existingEntries = db.prepare(`
      SELECT id FROM lexicon
      WHERE id IN (${placeholders})
    `).all(...uniqueIds);

    const deletedIds = existingEntries.map(entry => entry.id);

    const deleteTransaction = db.transaction(() => {
      return db.prepare(`
        DELETE FROM lexicon
        WHERE id IN (${placeholders})
      `).run(...uniqueIds);
    });

    const result = deleteTransaction();

    return res.json({
      success: true,
      message: "Bulk delete completed",
      requestedCount: uniqueIds.length,
      deletedCount: result.changes,
      notFoundCount: uniqueIds.length - result.changes,
      deletedIds
    });

  } catch (error) {
    console.error("Bulk Delete Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to delete lexicon entries"
    });
  }
});
// ==================================
// Delete Scientific Lexicon Entry
// ==================================
app.delete("/api/lexicon/:id", (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid lexicon ID"
      });
    }

    const result = db.prepare(`
      DELETE FROM lexicon WHERE id = ?
    `).run(id);

    if (result.changes === 0) {
      return res.status(404).json({
        success: false,
        message: "Lexicon entry not found"
      });
    }

    return res.json({
      success: true,
      message: "Lexicon entry deleted successfully",
      id
    });

  } catch (error) {
    console.error("Lexicon DELETE Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error"
    });
  }
});
// ==================================
// Scientific Lexicon Translation
// Supports written form and transliteration
// ==================================
app.post("/api/translate/lexicon", (req, res) => {
  try {
    const { script, words, to } = req.body || {};

    const supportedTargets = [
      "Arabic",
      "English",
      "Transliteration"
    ];

    // Validate script
    if (
      typeof script !== "string" ||
      !supportedScripts.includes(script)
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid script",
        supportedScripts
      });
    }

    // Validate words array
    if (!Array.isArray(words) || words.length === 0) {
      return res.status(400).json({
        success: false,
        error: "words must be a non-empty array"
      });
    }

    // Validate words content
    if (
      words.length > 500 ||
      words.some(word =>
        typeof word !== "string" ||
        !word.trim() ||
        word.trim().length > 500
      )
    ) {
      return res.status(400).json({
        success: false,
        error: "Provide up to 500 non-empty words, each with a maximum length of 500 characters."
      });
    }

    // Validate target language
    if (
      typeof to !== "string" ||
      !supportedTargets.includes(to)
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid target language",
        supportedTargets
      });
    }

    // Prepare database query
    const findWord = db.prepare(`
      SELECT written_form, transliteration,
             arabic_meaning, english_meaning,
             source, notes
      FROM lexicon
      WHERE script = ?
      AND (
        written_form = ?
        OR transliteration = ?
      )
      ORDER BY
        CASE
          WHEN written_form = ? THEN 0
          ELSE 1
        END
      LIMIT 1
    `);

    // Translate words
    const results = words.map(word => {
      const original = word.trim();

      const entry = findWord.get(
        script,
        original,
        original,
        original
      );

      if (!entry) {
        return {
          original,
          found: false,
          translated: null,
          message: "Word not found in scientific lexicon"
        };
      }

      let translated;

      if (to === "Arabic") {
        translated = entry.arabic_meaning;
      } else if (to === "English") {
        translated = entry.english_meaning;
      } else {
        translated = entry.transliteration;
      }

      return {
        original,
        found: true,
        writtenForm: entry.written_form,
        transliteration: entry.transliteration,
        translated,
        source: entry.source,
        notes: entry.notes
      };
    });

    // Collect unknown words
    const unknownWords = results
      .filter(item => !item.found)
      .map(item => item.original);

    return res.json({
      success: true,
      script,
      targetLanguage: to,
      totalWords: words.length,
      translatedWords: results.filter(item => item.found).length,
      unknownCount: unknownWords.length,
      results,
      unknownWords,
      translatedText: results
        .map(item =>
          item.found
            ? item.translated || "[No transliteration available]"
            : `[Unknown: ${item.original}]`
        )
        .join(" "),
      note: "Search supports both written hieroglyphic forms and transliteration. Translation uses exact lexicon entries and does not perform automatic grammar analysis."
    });

  } catch (error) {
    console.error("Lexicon Translation Error:", error);

    return res.status(500).json({
      success: false,
      error: "Translation failed"
    });
  }
});
// ==================================
// Mixed Text Translation API
// Splits text by spaces and searches each word
// ==================================
app.post("/api/translate/lexicon/text", (req, res) => {
  try {
    const { script, text, to } = req.body || {};

    const supportedTargets = [
      "Arabic",
      "English",
      "Transliteration"
    ];

    // Validate script
    if (
      typeof script !== "string" ||
      !supportedScripts.includes(script)
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid script",
        supportedScripts
      });
    }

    // Validate text
    if (
      typeof text !== "string" ||
      !text.trim() ||
      text.trim().length > 10000
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid text. Text is required and must not exceed 10000 characters."
      });
    }

    // Validate target language
    if (
      typeof to !== "string" ||
      !supportedTargets.includes(to)
    ) {
      return res.status(400).json({
        success: false,
        error: "Invalid target language",
        supportedTargets
      });
    }

    // Split text into words
    const cleanText = text.trim();
    const words = cleanText.split(/\s+/);

    if (words.length > 500) {
      return res.status(400).json({
        success: false,
        error: "Maximum 500 words allowed"
      });
    }

    // Prepare database query
    const findWord = db.prepare(`
      SELECT written_form, transliteration,
             arabic_meaning, english_meaning,
             source, notes
      FROM lexicon
      WHERE script = ?
      AND (
        written_form = ?
        OR transliteration = ?
      )
      ORDER BY
        CASE
          WHEN written_form = ? THEN 0
          ELSE 1
        END
      LIMIT 1
    `);

    // Translate each word
    const results = words.map(word => {
      const entry = findWord.get(
        script,
        word,
        word,
        word
      );

      if (!entry) {
        return {
          original: word,
          found: false,
          translated: null,
          message: "Word not found in scientific lexicon"
        };
      }

      let translated;

      if (to === "Arabic") {
        translated = entry.arabic_meaning;
      } else if (to === "English") {
        translated = entry.english_meaning;
      } else {
        translated = entry.transliteration;
      }

      return {
        original: word,
        found: true,
        writtenForm: entry.written_form,
        transliteration: entry.transliteration,
        translated,
        source: entry.source,
        notes: entry.notes
      };
    });

    // Collect unknown words
    const unknownWords = results
      .filter(item => !item.found)
      .map(item => item.original);

    return res.json({
      success: true,
      script,
      targetLanguage: to,
      originalText: cleanText,
      totalWords: words.length,
      translatedWords: results.filter(item => item.found).length,
      unknownCount: unknownWords.length,
      results,
      unknownWords,
      translatedText: results
        .map(item =>
          item.found
            ? item.translated || "[No translation available]"
            : `[Unknown: ${item.original}]`
        )
        .join(" "),
      note: "Text is split by spaces. Each word is matched against exact lexicon entries. This endpoint does not perform grammatical or sentence analysis."
    });

  } catch (error) {
    console.error("Lexicon Text Translation Error:", error);

    return res.status(500).json({
      success: false,
      error: "Text translation failed"
    });
  }
});
// ==================================
// Global Error Handler
// ==================================

app.use((err, req, res, next) => {
  console.error("Global Error:", err);

  if (res.headersSent) {
    return next(err);
  }

  // Handle invalid JSON
  if (
    err instanceof SyntaxError &&
    err.status === 400 &&
    "body" in err
  ) {
    return res.status(400).json({
      success: false,
      message: "Invalid JSON format"
    });
  }

  return res.status(500).json({
    success: false,
    message: "Internal server error"
  });
});

// ==================================
// Start Server
// ==================================

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("=================================");
  console.log("Ain Horus API is running");
  console.log(`Port: ${PORT}`);
  console.log(`URL: http://localhost:${PORT}`);
  console.log("=================================");
});