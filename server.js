const express = require("express");
const fs = require("fs");
const multer = require("multer");
const path = require("path");

const app = express();
const PORT = 3000;

app.use(express.json());
app.use(express.static("public"));

const upload = multer({ dest: "uploads/" });

// Папка БД
const dataDir = path.join(__dirname, "data");
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir);

const initJSON = (filename, defaultValue = []) => {
  const p = path.join(dataDir, filename);
  if (!fs.existsSync(p)) fs.writeFileSync(p, JSON.stringify(defaultValue, null, 2), "utf-8");
};

initJSON("students.json");
initJSON("rooms.json");
initJSON("applications.json");

const readDB = (file) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dataDir, file), "utf-8"));
  } catch (e) {
    return [];
  }
};

const writeDB = (file, data) => {
  fs.writeFileSync(path.join(dataDir, file), JSON.stringify(data, null, 2), "utf-8");
};

// ==========================================
// 💡 СУПЕР-МИГРАЦИЯ: Лечим базу студентов при старте!
// ==========================================
function healDatabases() {
  const studentsPath = path.join(dataDir, "students.json");
  let raw = "";
  if (fs.existsSync(studentsPath)) {
    raw = fs.readFileSync(studentsPath, "utf-8").trim();
  }

  let students = [];
  try {
    students = JSON.parse(raw);
  } catch (e) {
    // Если в файле лежит JS-код вида "const students = [...]"
    const arrayMatch = raw.match(/\[\s*\{[\s\S]*\}\s*\]/);
    if (arrayMatch) {
      try {
        students = eval(arrayMatch[0]);
      } catch (evalErr) {
        console.error("❌ Не удалось расшифровать базу студентов:", evalErr);
      }
    }
  }

  if (Array.isArray(students) && students.length > 0) {
    let touched = false;
    students = students.map((s, index) => {
      // 1. Если нет ID — генерируем!
      if (!s.id) {
        s.id = "std_" + Date.now() + "_" + Math.random().toString(36).substr(2, 5) + "_" + index;
        touched = true;
      }
      // 2. Если интересы строка — бьем в массив!
      if (typeof s.interests === "string") {
        s.interests = s.interests.split(/[,;]/).map(i => i.trim().toLowerCase()).filter(Boolean);
        touched = true;
      }
      return s;
    });

    if (touched) {
      writeDB("students.json", students);
      console.log(`✅ [База Данных]: База нормализована! Успешно обработано ${students.length} студентов.`);
    }
  }
}
// Запускаем лечение базы перед стартом
healDatabases();

// Встроенный парсер CSV
function parseCSV(filePath) {
  const content = fs.readFileSync(filePath, "utf-8");
  const lines = content.split(/\r?\n/).filter(line => line.trim() !== "");
  if (lines.length < 2) return [];

  const headers = lines[0].split(",").map(h => h.trim());
  const result = [];

  for (let i = 1; i < lines.length; i++) {
    const values = lines[i].split(",").map(v => v.trim());
    const obj = {};
    headers.forEach((header, index) => {
      obj[header] = values[index] || "";
    });
    result.push(obj);
  }
  return result;
}

// Помощники нормализации
function normalizeGender(g) {
  if (!g) return "Any";
  g = g.toLowerCase().trim();
  if (g === "мужской" || g === "м" || g === "male") return "male";
  if (g === "женский" || g === "ж" || g === "female") return "female";
  return "Any";
}

function normalizeSleep(s) {
  if (!s) return "Any";
  s = s.toLowerCase().trim();
  if (s === "ночной" || s === "сова" || s === "night" || s === "owl" || s === "ночь") return "Сова";
  if (s === "дневной" || s === "жаворонок" || s === "day" || s === "lark" || s === "день") return "Жаворонок";
  return "Any";
}

function getInterestsArray(interests) {
  if (Array.isArray(interests)) return interests.map(i => i.toLowerCase().trim());
  if (typeof interests === "string") {
    return interests.split(/[,;]/).map(i => i.trim().toLowerCase()).filter(Boolean);
  }
  return [];
}

// --------------------
// STUDENTS API
// --------------------
app.post("/api/students/upload", upload.single("file"), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Файл не прикреплен" });

    const parsed = parseCSV(req.file.path);
    const students = parsed.map(row => ({
      id: "std_" + Date.now() + "_" + Math.random().toString(36).substr(2, 5),
      name: row.name || "Unknown Student",
      gender: row.gender || "Any",
      birthdate: row.birthdate || "",
      sleepMode: row.sleepMode || "Any",
      faculty: row.faculty || "",
      course: row.course || "1",
      group: row.group || "",
      studiesForm: row.studiesForm || "Очная",
      workProjects: row.workProjects || "",
      interests: row.interests || ""
    }));

    const existing = readDB("students.json");
    writeDB("students.json", [...existing, ...students]);
    fs.unlinkSync(req.file.path);

    // Вызываем лечение базы данных сразу после CSV-импорта
    healDatabases();

    res.json({ success: true, added: students.length });
  } catch (error) {
    res.status(500).json({ error: "Ошибка разбора файла: " + error.message });
  }
});

app.get("/api/students", (req, res) => {
  res.json(readDB("students.json"));
});

app.delete("/api/students", (req, res) => {
  writeDB("students.json", []);
  writeDB("applications.json", []);
  res.json({ success: true });
});

// --------------------
// ROOMS CRUD
// --------------------
app.get("/api/rooms", (req, res) => {
  const rooms = readDB("rooms.json");
  const apps = readDB("applications.json");

  const result = rooms.map(room => {
    const occupied = apps.filter(a => a.roomId == room.id && a.status === "approved").length;
    return { ...room, occupied };
  });

  res.json(result);
});

app.post("/api/rooms", (req, res) => {
  const rooms = readDB("rooms.json");
  const newRoom = {
    id: "room_" + Date.now(),
    name: req.body.name,
    capacity: parseInt(req.body.capacity) || 2,
    requiredGender: req.body.requiredGender || "Any",
    preferredSleepMode: req.body.preferredSleepMode || "Any",
    preferredFaculty: req.body.preferredFaculty || "",
    interests: req.body.interests ? req.body.interests.split(",").map(i => i.trim().toLowerCase()) : []
  };

  rooms.push(newRoom);
  writeDB("rooms.json", rooms);
  res.json(newRoom);
});

app.delete("/api/rooms/:id", (req, res) => {
  let rooms = readDB("rooms.json");
  rooms = rooms.filter((r) => r.id != req.params.id);
  writeDB("rooms.json", rooms);

  let apps = readDB("applications.json");
  apps = apps.filter(a => a.roomId != req.params.id);
  writeDB("applications.json", apps);

  res.json({ success: true });
});

// --------------------
// MATCHING ALGORITHM (Балльная модель совместимости)
// --------------------
function getCompatibilityScore(student, room) {
  const sGender = normalizeGender(student.gender);
  const rGender = normalizeGender(room.requiredGender);

  // 1. Половое ограничение комнаты (Жесткий фильтр)
  if (rGender !== "Any" && sGender !== rGender) {
    return 0;
  }

  let score = 40; // Базовый комфортный коэффициент

  // 2. Режим сна
  const sSleep = normalizeSleep(student.sleepMode);
  const rSleep = normalizeSleep(room.preferredSleepMode);
  if (rSleep !== "Any") {
    if (sSleep === rSleep) {
      score += 20;
    } else {
      score -= 10;
    }
  }

  // 3. Факультет
  if (room.preferredFaculty && student.faculty) {
    if (student.faculty.toLowerCase().trim() === room.preferredFaculty.toLowerCase().trim()) {
      score += 20;
    }
  }

  // 4. Общие хобби / интересы (до +20 баллов)
  const sInterests = getInterestsArray(student.interests);
  const rInterests = getInterestsArray(room.interests);
  if (rInterests.length > 0 && sInterests.length > 0) {
    const common = sInterests.filter(i => rInterests.includes(i));
    score += common.length * 10;
  }

  return Math.max(0, Math.min(score, 100));
}

// Эндпоинт мэтчинга
app.get("/api/rooms/:id/match", (req, res) => {
  const rooms = readDB("rooms.json");
  const students = readDB("students.json");
  const apps = readDB("applications.json");

  const room = rooms.find((r) => r.id == req.params.id);
  if (!room) return res.status(404).json({ error: "Room not found" });

  const occupiedCount = apps.filter(a => a.roomId == room.id && a.status === "approved").length;
  if (occupiedCount >= room.capacity) {
    return res.json([]); 
  }

  // Фильтр 1: Исключаем тех, у кого уже статус одобрен в ЛЮБУЮ комнату
  const approvedStudentIds = apps.filter(a => a.status === "approved").map(a => a.studentId);
  
  // Фильтр 2: Исключаем тех, у кого отклонено именно в ЭТУ комнату
  const rejectedInThisRoomIds = apps.filter(a => a.roomId == room.id && a.status === "rejected").map(a => a.studentId);

  const availableStudents = students.filter(s => 
    s.id && !approvedStudentIds.includes(s.id) && !rejectedInThisRoomIds.includes(s.id)
  );

  const scored = availableStudents.map((s) => ({
    ...s,
    score: getCompatibilityScore(s, room)
  }));

  scored.sort((a, b) => b.score - a.score);
  res.json(scored);
});

// --------------------
// APPLICATIONS
// --------------------
app.get("/api/applications", (req, res) => {
  const apps = readDB("applications.json");
  const students = readDB("students.json");
  const rooms = readDB("rooms.json");

  // Фильтруем битые старые логи (с ID === "undefined")
  const validApps = apps.filter(app => app.studentId !== "undefined" && app.roomId !== "undefined");

  const richApps = validApps.map(app => {
    const student = students.find(s => s.id === app.studentId) || { name: "Удаленный студент" };
    const room = rooms.find(r => r.id === app.roomId) || { name: "Удаленная комната" };
    return {
      ...app,
      studentName: student.name,
      roomName: room.name
    };
  });

  res.json(richApps);
});

app.post("/api/applications", (req, res) => {
  const apps = readDB("applications.json");
  const rooms = readDB("rooms.json");

  const { studentId, roomId, status, reason } = req.body;

  if (!studentId || studentId === "undefined") {
    return res.status(400).json({ error: "Передан невалидный ID студента!" });
  }

  if (status === "approved") {
    const room = rooms.find(r => r.id == roomId);
    const occupied = apps.filter(a => a.roomId == roomId && a.status === "approved").length;
    if (room && occupied >= room.capacity) {
      return res.status(400).json({ error: "Комната уже полностью заполнена!" });
    }
  }

  const appObj = {
    id: "app_" + Date.now(),
    studentId,
    roomId,
    status,
    reason: reason || "",
    timestamp: new Date().toLocaleString("ru-RU")
  };

  apps.push(appObj);
  writeDB("applications.json", apps);

  res.json(appObj);
});

app.listen(PORT, () => {
  console.log(`Сервер запущен на http://localhost:${PORT}`);
});