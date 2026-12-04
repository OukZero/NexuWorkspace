cd /c/Users/marti/Nexu/NexuWorkspace
npx tsc .pv/entry2.tsx --ignoreConfig --outDir .pv/js --jsx react-jsx --module commonjs --target es2022 --esModuleInterop --skipLibCheck --types node 2>&1 | grep -v TS5108 | head -5
node .pv/js/.pv/entry2.js "$@"
