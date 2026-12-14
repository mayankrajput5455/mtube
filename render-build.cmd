@echo off
:: Step 1: Install npm dependencies
npm install

:: Step 2: Download yt-dlp using Node.js (curl/wget may not be available)
node -e "
const https = require('https');
const fs = require('fs');
const path = require('path');

const filePath = '/tmp/yt-dlp';
const file = fs.createWriteStream(filePath);
const request = https.get('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp', (response) => {
  response.pipe(file);
  file.on('finish', () => {
    file.close();
    // Make executable and move to usr/local/bin
    try {
      // On Linux, use shell commands via child_process
      const { exec } = require('child_process');
      exec('chmod +x ' + filePath, (err) => {
        if (err) throw err;
        exec('mv ' + filePath + ' /usr/local/bin/yt-dlp', (err2) => {
          if (err2) throw err2;
          exec('chmod +x /usr/local/bin/yt-dlp', (err3) => {
            if (err3) throw err3;
            console.log('yt-dlp installed successfully');
            // Now install FFmpeg
            const { exec } = require('child_process');
            exec('apt-get update && apt-get install -y ffmpeg', (err4) => {
              if (err4) throw err4;
              console.log('FFmpeg installed successfully');
              process.exit(0);
            });
          });
        });
      });
    } catch (e) {
      console.error('Error:', e.message);
      process.exit(1);
    }
  });
});

request.on('error', (error) => {
  console.error('Download error:', error.message);
  process.exit(1);
});
"

:: Step 3: Start the server
node server/server.js