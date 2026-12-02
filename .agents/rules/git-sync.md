---
trigger: always_on
---

# Sincronización automática Laptop ↔ Escritorio (Git)

- Antes de leer o modificar archivos cuando el usuario retome el trabajo en este repositorio, ejecuta `git pull --rebase --autostash origin main` para traer siempre los últimos cambios subidos desde el otro computador (laptop o escritorio).
- Al terminar cualquier cambio en el código, haz `git add` + `git commit` + `git push origin main` para que el otro computador y Render queden actualizados al instante.
