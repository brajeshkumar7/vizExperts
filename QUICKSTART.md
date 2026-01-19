# Quick Start Guide

## 🚀 Running the Project

You can run this project in this way:
1. **Using Docker** - Easiest, everything runs in containers

---

## Docker

### Prerequisites
- Docker Desktop installed and running
- Docker Compose (usually included with Docker Desktop)

### Steps

1. **Navigate to project root:**
   ```bash
   cd d:\vizExperts
   ```

2. **Start all services:**
   ```bash
   docker-compose up -d
   ```
   
   This will:
   - Build the backend and frontend Docker images
   - Start MongoDB container
   - Start backend container (port 3001)
   - Start frontend container (port 3000)

3. **Wait for services to start** (about 30-60 seconds)
 
4. **Access the application:**
   - **Frontend UI**: http://localhost:3000
   - **Backend API**: http://localhost:3001
   - **Health Check**: http://localhost:3001/health
5. **View logs:**
   ```bash
   # All services
   docker-compose logs -f
   
   # Backend only
   docker-compose logs -f backend
   
   # Frontend only
   docker-compose logs -f frontend
   ```

6. **Stop services:**
   ```bash
   docker-compose down
   ```

7. **Stop and remove volumes (clean slate):**
   ```bash
   docker-compose down -v
   ```
8. **Rebuild and start (this will pick up the code fix)**
   ```docker-compose up -d --build frontend
   ```

**Or rebuild everything**
   ```docker-compose up -d --build
   ```
9. **Restart just the frontend/backend container**
   ```docker-compose restart frontend/backend
   ```
---

## 🧪 Testing the Application

1. **Open browser:** http://localhost:3000

2. **Upload a ZIP file:**
   - Click or drag & drop a ZIP file
   - Watch the progress bar and chunk grid
   - See real-time upload speed and ETA

3. **Test resume functionality:**
   - Start an upload
   - Refresh the page
   - Enter the Upload ID to resume

4. **Test retry logic (optional):**
   - Set `SIMULATE_FAILURES=true` in backend `.env`
   - Restart backend
   - Upload a file - you'll see retries in action

---

## 🔍 Troubleshooting

### Port Already in Use
If ports 3000, 3001, or 27017 are already in use:

**Docker:**
- Edit `docker-compose.yml` and change port mappings:
  ```yaml
  ports:
    - "3002:3001"  # Change 3001 to 3002
  ```

**Local:**
- Stop the service using the port
- Or change the port in `.env` files

### MongoDB Connection Issues

**Docker:**
```bash
# Check if MongoDB is running
docker ps | grep mongodb

# Check MongoDB logs
docker-compose logs mongodb
```

**Local:**
- Verify MongoDB is running: `mongosh` or check services
- Verify connection string in `.env` matches your MongoDB setup

### Backend Won't Start

1. **Check dependencies:**
   ```bash
   cd backend
   rm -rf node_modules package-lock.json
   npm install
   ```

2. **Check logs:**
   ```bash
   # Docker
   docker-compose logs backend
   
   # Local
   # Check terminal output
   ```

### Frontend Can't Connect to Backend

1. **Check backend is running:**
   - Visit http://localhost:3001/health
   - Should return: `{"status":"ok",...}`

2. **Check CORS:**
   - Backend has CORS enabled
   - If using different ports, update `vite.config.js` proxy settings

3. **Check API URL:**
   - Frontend uses `VITE_API_URL` environment variable
   - Default: `http://localhost:3001`

---

## 📊 Monitoring

### Check Service Status

**Docker:**
```bash
docker-compose ps
```

**Health Checks:**
- Backend: http://localhost:3001/health
- Frontend: http://localhost:3000 (should load)

### View Uploads

**MongoDB:**
```bash
# Using Docker
docker exec -it upload-mongodb mongosh -u admin -p password123 --authenticationDatabase admin

# Then in MongoDB shell:
use uploads
db.uploads.find().pretty()
db.chunks.find().pretty()
```

**File System:**
- Uploaded files: `backend/uploads/` (Docker) or `backend/uploads/` (local)

---

## 🛑 Stopping the Project

### Docker
```bash
# Stop services (keeps data)
docker-compose stop

# Stop and remove containers (keeps volumes)
docker-compose down

# Stop and remove everything including volumes
docker-compose down -v
```

### Local Development
- Press `Ctrl+C` in each terminal running services
- Stop MongoDB if running locally

---

## 📝 Next Steps

- Read the full [README.md](README.md) for architecture details
- Test with large files (>1GB) to see chunking in action
- Try the resume functionality
- Check the cleanup job (runs every hour)

---

## 🆘 Need Help?

- Check logs: `docker-compose logs -f`
- Verify all services are running: `docker-compose ps`
- Check MongoDB connection
- Ensure ports are not blocked by firewall
