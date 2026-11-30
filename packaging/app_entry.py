"""Entry point for the packaged OpenCam.app."""
import multiprocessing

if __name__ == "__main__":
    multiprocessing.freeze_support()
    from opencam.desktop import main
    main()
