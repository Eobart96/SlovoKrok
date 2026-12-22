<p align="center"><img src="docs/screenshots/banner.svg" alt="SlovoKrok — словацкий, шаг за шагом" width="100%"></p>

<h1 align="center">Словацкий, шаг за шагом</h1>
<p align="center"><strong>Самостоятельное изучение словацкого языка · уровень A1</strong></p>
<p align="center">Уроки и практика с объяснениями на русском языке</p>

SlovoKrok помогает последовательно изучать словацкий: проходить темы, выполнять упражнения, читать тексты, делать домашние задания и повторять слова. Это отдельная версия приложения для знакомства с проектом и подготовки к поступлению в Словакию.

![Экран курса SlovoKrok](docs/screenshots/course.jpg)

## Текущая версия

**Публичная сборка A1: `2026-11-25-a1-architecture`** · идентификатор сборки: `a1-release-2026-11-25-a1-architecture`. В настройках frontend-пакета указан номер `0.4.0`. Это отдельный снимок для показа проекта с курсом A1.

## Внутри приложения

- **Уроки A1** — материалы и последовательность тем для изучения языка.
- **Практика** — готовые задания, чтение и домашняя работа.
- **Повторение** — словарь и работа над ошибками.
- **Личный прогресс** — данные сохраняются локально на компьютере.
- **Офлайн-проверка** — готовые задания можно проверять без ИИ-преподавателя.

## Скриншоты

Скриншоты сохранены из предыдущей сборки проекта: отдельные элементы интерфейса в этой версии могут отличаться. На них использованы демонстрационные данные.

<table>
<tr>
<td width="50%"><strong>Упражнения</strong><br><br><a href="docs/screenshots/exercises.jpg"><img src="docs/screenshots/exercises.jpg" alt="Экран упражнений" width="100%"></a></td>
<td width="50%"><strong>Чтение</strong><br><br><a href="docs/screenshots/reading.jpg"><img src="docs/screenshots/reading.jpg" alt="Экран чтения" width="100%"></a></td>
</tr>
<tr>
<td width="50%"><strong>Знакомство с приложением</strong><br><br><a href="docs/screenshots/welcome.jpg"><img src="docs/screenshots/welcome.jpg" alt="Приветственный экран" width="100%"></a></td>
<td width="50%"><strong>Настройки заданий</strong><br><br><a href="docs/screenshots/task-pack.jpg"><img src="docs/screenshots/task-pack.jpg" alt="Настройки заданий" width="100%"></a></td>
</tr>
</table>

## Запуск на Windows

Понадобятся **Windows 10/11**, **Node.js 20+** и **Python 3.12+**. Для установки зависимостей требуется интернет.

1. Скачайте проект или клонируйте репозиторий:

   ```powershell
   git clone https://github.com/Eobart96/SlovoKrok.git
   cd SlovoKrok
   ```

2. Запустите `setup-backend.cmd` для установки зависимостей backend.
3. Соберите интерфейс:

   ```powershell
   cd frontend
   npm ci
   npm run build
   cd ..
   ```

4. Запустите `start.cmd`. Для остановки используйте `stop.cmd`, для проверки состояния — `status.cmd`.

Данные хранятся отдельно в `%LOCALAPPDATA%\SlovoKrok-Server-Preview`.

## О версии

Это снимок серверной сборки `2026-11-25-a1-architecture`: однопользовательское приложение с SQLite, без входа. Уровень A2, ИИ-преподаватель и экраны администратора в него не входят. Офлайн-проверка открытых ответов может быть приблизительной. Версия не предназначена для публикации как готовый многопользовательский сервис.

| Папка | Содержимое |
| --- | --- |
| `frontend/` | Интерфейс на Next.js, React и TypeScript |
| `backend/` | Сервер на FastAPI и SQLAlchemy |
| `course-content/` | Учебный план и методика A1 |
| `scripts/` | Скрипты запуска и проверки |

Для проверки интерфейса выполните в папке `frontend` команды `npm run test:unit` и `npm run typecheck`. Список файлов исходного снимка и их контрольные суммы находятся в `SOURCE_MANIFEST.json`.

## Лицензия

[MIT](LICENSE)
