// Ningún test escribe en la carpeta de copias real (#550): la importación hace una copia previa
// y, con AUTO_BACKUP_DIR heredada del contenedor, rotaría las copias de verdad. Los tests que
// necesitan la carpeta fijan la suya.
delete process.env.AUTO_BACKUP_DIR;
