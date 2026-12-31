# How connectors work

## What a connector is

A **connector** is a named link to a real folder on your machine. When you open a connector in fileCAB, you see the files that are really in that folder.

Nothing is moved or copied. fileCAB only looks into the folder and works with the files where they already are. If you change a file in fileCAB, you are changing the real file.

A fresh install starts with two connectors:

- **Rosewood**, your own folder at `~/Rosewood`, for your files.
- **Help**, a folder of guides. Each ROM on your desk can add its own booklet here.

## Add a connector

1. On the connector list, click **Add connector**.
2. Type a **Name**.
3. Type the folder path, or click **Browse** to pick the folder.
4. If you like, choose an **Icon**, an image icon, or a **Color**.
5. Click **Save**.

## Star a connector

Click the star (☆) beside a connector to keep it at the top of the list. Click it again (★) to unstar it.

## Edit a connector

Click **Edit** beside a connector to change its name, folder, icon, or color, then click **Save**.

## Remove a connector

Click **Remove** beside a connector and confirm. Only the connector leaves the list. **The folder stays on disk**, with everything in it.

## Inside a connector

- Click a folder to go into it. The trail at the top takes you back.
- Click a file to preview it on the right.
- **Pop** opens a file in its own window.
- The list shows every type of file. Images, .sky files from Mira.ide, plain text, and code open as previews. HTML is shown as text.
- A file without a preview shows its size and the date it was last changed. Use **Pop onto desk** to open it in its own window.
- Markdown files (`.md`) open as a formatted page. Use **Preview** and **Edit** to switch between reading and changing the text.

## fileCAB and sideCAB

**sideCAB** is the cabinet that sits at the side of the desk. It shows the notes and details for the file you are on, and follows along as you move from file to file.

sideCAB keeps no files of its own. It reads and writes through fileCAB, so a file needs to be inside one of your fileCAB connectors for sideCAB to work with it.
